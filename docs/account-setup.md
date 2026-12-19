# Optional PassShift accounts

The default SAM stack supports guest use. Enable accounts after the CloudFront site exists and the real AWS release gate in the README passes. The optional resources are a Cognito Lite user pool and public OAuth client, an HTTP API with a JWT authorizer, a Lambda function, and a private DynamoDB table. Review [Cognito](https://aws.amazon.com/cognito/pricing/), [DynamoDB](https://aws.amazon.com/dynamodb/pricing/) and [API Gateway](https://aws.amazon.com/api-gateway/pricing/) pricing and account-specific Free Tier eligibility before enabling them. Check Secrets Manager charges if Google federation is needed.

## Configuration

Use these SAM parameters alongside the existing deployment configuration. Values are case-sensitive. Leave the defaults in place for guest-only installations.

| Parameter | Value when enabling accounts |
|---|---|
| `EnableAccounts` | `true` |
| `AccountSiteOrigin` | Existing `SiteUrl` output, with no trailing slash. Use `http://localhost:5173` for an intentional local OAuth test installation. |
| `AccountDomainPrefix` | A unique lowercase Cognito prefix in `ap-south-1`. |
| `GoogleOAuthClientId` | Optional Google OAuth web client ID. |
| `GoogleOAuthSecretId` | Optional Secrets Manager secret name or ARN with a `client_secret` JSON field. |

The Cognito app client registers `${AccountSiteOrigin}/` for both the authorization callback and logout return. It supports authorization-code flow with PKCE. Its public client ID is safe for a browser build. Account signup verifies the email address. Access tokens are valid for 15 minutes.

For Google, configure the OAuth web client in Google Cloud with the authorized redirect URI `https://<AccountDomainPrefix>.auth.ap-south-1.amazoncognito.com/oauth2/idpresponse`. Store its secret in AWS Secrets Manager in the deployment region and grant the deployment role permission to read that particular secret. Provide both Google parameters to create the identity provider. Keep the client secret in Secrets Manager throughout configuration and deployment. The browser obtains Cognito tokens for both types of sign-in.

Once the authorized deployment and AWS gate succeed, set the frontend environment from the stack outputs before building and uploading the site per the README.

| Frontend build setting | Stack output or value |
|---|---|
| `VITE_COGNITO_DOMAIN` | `CognitoDomain` |
| `VITE_COGNITO_CLIENT_ID` | `CognitoClientId` |
| `VITE_COGNITO_GOOGLE_ENABLED` | `CognitoGoogleEnabled` (`true` or `false`) |
| `VITE_API_BASE_URL` | Empty for the deployed same-origin site. For local testing against an account-enabled stack, use its `SiteUrl` so both account and forecast requests route through CloudFront. |

When testing with localhost, keep `AllowedOrigin` set to the exact local frontend origin as well. The account-enabled stack routes `/v1/me` to `AccountApiBaseUrl`; `ApiBaseUrl` still refers to the public forecast API. The CloudFront account path disables caching and forwards the Authorization header. Direct account API requests permit cross-origin calls only from `AccountSiteOrigin`.

## Profile API

Each request requires a valid Cognito access token in `Authorization: Bearer <token>`. API Gateway checks the token and the Lambda obtains the owner exclusively from the verified `sub` claim.

| Request | Response |
|---|---|
| `GET /v1/me` | `200 {"version":0,"profile":null}` on first use, otherwise the current version and saved profile. |
| `PUT /v1/me` | JSON body `{"version":0,"profile":{}}`. Uses the current version and returns the saved profile at the next version. |
| Concurrent or stale update | `409 {"error":"PROFILE_VERSION_CONFLICT"}`. Read the latest profile and reconcile the pending changes before retrying. An immediate retry with identical data returns the already saved version. |
| Invalid or expired token | `401` (token or route validation may also reject unauthorized scopes with `403`). |
| Invalid profile | `400`, `413` if the UTF-8 body exceeds 64 KiB, or `415` for unsupported content type. Profile values must be JSON, with finite numbers, depth up to 16 and no prototype-related keys. |

Responses use `Cache-Control: no-store`. The table encrypts data at rest with DynamoDB default encryption. It has no stream or public API permissions. The owner identifier and profile contents never enter Lambda logs. Removing or replacing account resources retains the profile table and user pool to preserve saved data. Re-enabling a disabled account stack creates new resources, so plan a private data migration or intentional deletion before disabling accounts.

## AWS release verification

After enabling accounts in a verified deployment, exercise the following with authorized test accounts. Keep credentials, profile contents and full tokens out of evidence, logs and screenshots.

1. Confirm an anonymous request to `/v1/me` returns `401` and public forecast routes still respond.
2. Sign up with email, verify the inbox link or code, and complete the hosted callback. Repeat with Google if enabled. Verify cancellation and sign-out return to the app.
3. Save a profile, reload it in a second signed-in browser, and confirm the data and version agree. Retry the same write version and body and confirm no incremental version change. Submit another write at the old version and confirm `409`.
4. Sign in as a different test account and verify it receives an empty profile. Confirm no cross-account data appears through either the app or the API.
5. Test the authenticated route on CloudFront and directly, including unauthorized and expired tokens. Check browser console and network errors with Playwright MCP. Confirm the response is never cached and no private data or tokens appear in CloudWatch logs.

The setup and handler have local validation and mocked storage tests. Real AWS provisioning, email delivery, Google registration and OAuth callbacks require the separate authorized AWS release.

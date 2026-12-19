/*
 * PassShift ESP32 BLE Environmental Sensor — reference sketch
 * ------------------------------------------------------------------
 * Streams temperature (0x2A6E), humidity (0x2A6F) and pressure (0x2A6D)
 * over the Bluetooth SIG Environmental Sensing Service (0x181A) so the
 * PassShift "Field Sensor (BLE)" card can compare live roadside readings
 * with the active cloud forecast.
 *
 * Hardware: ESP32 dev board + BME280 breakout (I2C: SDA=21, SCL=22, 3V3).
 * Libraries: "Adafruit BME280 Library" and "Adafruit Unified Sensor"
 *            from the Arduino Library Manager.
 *
 * Encoding used by the PassShift Web Bluetooth client (services/bleSensor.ts):
 *   Temperature 0x2A6E : int16  little-endian = temperature_C * 100
 *   Humidity    0x2A6F : uint16 little-endian = relative_humidity_% * 100
 *   Pressure    0x2A6D : uint32 little-endian = pressure_Pa * 10
 *                        (Web client: raw / 10 = Pa, then / 100 = hPa)
 *
 * Note: This is a reference sketch for a field sensor node. It is not
 * calibrated for aviation or avalanche decision-making. In PassShift it is
 * clearly labelled as a BLE / simulated ground-truth sensor, never cloud
 * forecast telemetry.
 */

#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BME280.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

static const char *DEVICE_NAME = "PassShift-Dhundi-Node";
// Standard 16-bit Environmental Sensing Service UUIDs (base ...-0000-1000-8000-00805f9b34fb)
static const char *SERVICE_UUID      = "0000181A-0000-1000-8000-00805F9B34FB";
static const char *TEMPERATURE_UUID  = "00002A6E-0000-1000-8000-00805F9B34FB";
static const char *HUMIDITY_UUID     = "00002A6F-0000-1000-8000-00805F9B34FB";
static const char *PRESSURE_UUID     = "00002A6D-0000-1000-8000-00805F9B34FB";

Adafruit_BME280 bme;
BLEServer *bleServer = nullptr;
BLECharacteristic *tempCharacteristic = nullptr;
BLECharacteristic *humidityCharacteristic = nullptr;
BLECharacteristic *pressureCharacteristic = nullptr;
bool sensorConnected = false;

class SensorServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *server) override {
    sensorConnected = true;
    Serial.println("BLE client connected");
  }
  void onDisconnect(BLEServer *server) override {
    sensorConnected = false;
    Serial.println("BLE client disconnected — advertising again");
    server->startAdvertising();
  }
};

void writeInt16LE(BLECharacteristic *characteristic, int16_t value) {
  uint8_t bytes[2] = { static_cast<uint8_t>(value & 0xFF), static_cast<uint8_t>((value >> 8) & 0xFF) };
  characteristic->setValue(bytes, sizeof(bytes));
  characteristic->notify();
}

void writeUint16LE(BLECharacteristic *characteristic, uint16_t value) {
  uint8_t bytes[2] = { static_cast<uint8_t>(value & 0xFF), static_cast<uint8_t>((value >> 8) & 0xFF) };
  characteristic->setValue(bytes, sizeof(bytes));
  characteristic->notify();
}

void writeUint32LE(BLECharacteristic *characteristic, uint32_t value) {
  uint8_t bytes[4] = {
    static_cast<uint8_t>(value & 0xFF), static_cast<uint8_t>((value >> 8) & 0xFF),
    static_cast<uint8_t>((value >> 16) & 0xFF), static_cast<uint8_t>((value >> 24) & 0xFF)
  };
  characteristic->setValue(bytes, sizeof(bytes));
  characteristic->notify();
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22); // SDA, SCL — adjust to your board if needed
  if (!bme.begin(0x76) && !bme.begin(0x77)) {
    Serial.println("BME280 not found at 0x76/0x77 — check wiring and power");
    while (true) { delay(1000); }
  }

  BLEDevice::init(DEVICE_NAME);
  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new SensorServerCallbacks());

  BLEService *service = bleServer->createService(SERVICE_UUID);
  tempCharacteristic = service->createCharacteristic(
    TEMPERATURE_UUID,
    BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY
  );
  tempCharacteristic->addDescriptor(new BLE2902());

  humidityCharacteristic = service->createCharacteristic(
    HUMIDITY_UUID,
    BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY
  );
  humidityCharacteristic->addDescriptor(new BLE2902());

  pressureCharacteristic = service->createCharacteristic(
    PRESSURE_UUID,
    BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY
  );
  pressureCharacteristic->addDescriptor(new BLE2902());

  service->start();
  BLEAdvertising *advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  advertising->setMinPreferred(0x06);
  advertising->setMinPreferred(0x12);
  BLEDevice::startAdvertising();
  Serial.println("PassShift BLE sensor advertising as " + String(DEVICE_NAME));
}

void loop() {
  if (sensorConnected) {
    const float temperatureC = bme.readTemperature();
    const float humidityPct = bme.readHumidity();
    const float pressureHpa = bme.readPressure() / 100.0F;
    const float pressurePa = pressureHpa * 100.0F;

    writeInt16LE(tempCharacteristic, static_cast<int16_t>(lround(temperatureC * 100.0F)));
    writeUint16LE(humidityCharacteristic, static_cast<uint16_t>(lround(humidityPct * 100.0F)));
    writeUint32LE(pressureCharacteristic, static_cast<uint32_t>(lround(pressurePa * 10.0F)));

    Serial.printf("T=%.2f°C RH=%.2f%% P=%.2f hPa\n", temperatureC, humidityPct, pressureHpa);
  }
  delay(1000);
}

// Calicut Bus tracker: ESP32 + SIMCom A7672S (4G Cat-1) + GPS module (ATGM336H / NEO-6M / NEO-M8N)
// Libraries (Arduino Library Manager): TinyGSM, TinyGPSPlus
// Wiring: GPS TX -> GPIO16 | modem TX -> GPIO26, modem RX -> GPIO27, modem PWRKEY -> GPIO4
// Sends one small HTTP GET every 10 s while moving, every 60 s while standing.
// With no network it keeps the last 60 positions and sends them when the network returns (history only).
// Optional: bus supply voltage through a 100k/10k divider on GPIO34 (set VOLT_PIN to -1 if not fitted).

#define TINY_GSM_MODEM_A7672X
#define TINY_GSM_RX_BUFFER 512
#include <TinyGsmClient.h>
#include <TinyGPS++.h>

// ---- set per bus ----
const char BUS_ID[] = "KL11A1234";
const char KEY[]    = "changeme";
const char HOST[]   = "your-server.example.com";
const int  PORT     = 80;
const char APN[]    = "airtelgprs.com";   // jionet / www (Vi) / bsnlnet
// ---------------------

#define GPS_RX 16
#define MODEM_RX 26
#define MODEM_TX 27
#define MODEM_PWRKEY 4
#define MOVE_MS 10000UL
#define IDLE_MS 60000UL
#define MOVING_KMPH 5.0
#define VOLT_PIN 34
#define BUF 60

struct Fix { float la, lo; int s; unsigned long t; };
Fix buf[BUF]; int bufN = 0;

HardwareSerial gpsSerial(1), modemSerial(2);
TinyGsm modem(modemSerial);
TinyGsmClient net(modem);
TinyGPSPlus gps;
unsigned long lastSend = 0, lastOk = 0;

void modemOn() {
  pinMode(MODEM_PWRKEY, OUTPUT);
  digitalWrite(MODEM_PWRKEY, HIGH); delay(100);
  digitalWrite(MODEM_PWRKEY, LOW);  delay(1000);   // check your breakout: some invert PWRKEY
  digitalWrite(MODEM_PWRKEY, HIGH); delay(8000);
}

bool online() {
  if (modem.isGprsConnected()) return true;
  if (!modem.testAT(2000)) { modemOn(); if (!modem.restart()) return false; }
  if (!modem.waitForNetwork(60000L)) return false;
  return modem.gprsConnect(APN, "", "");
}

void feedGps(unsigned long ms) {
  unsigned long t = millis();
  do { while (gpsSerial.available()) gps.encode(gpsSerial.read()); } while (millis() - t < ms);
}

bool httpGet(const char *path) {
  if (!online()) return false;
  if (!net.connect(HOST, PORT, 10)) return false;
  net.print(String("GET ") + path + " HTTP/1.1\r\nHost: " + HOST + "\r\nConnection: close\r\n\r\n");
  unsigned long t = millis(); String line = "";
  while (net.connected() && millis() - t < 8000) {
    while (net.available()) { char c = net.read(); if (c == '\n') { net.stop(); return line.indexOf(" 200") > 0; } line += c; }
  }
  net.stop();
  return false;
}

bool sendFix(const Fix &f, bool live) {
  char path[160];
  int n = snprintf(path, sizeof(path), "/u?k=%s&id=%s&la=%.5f&lo=%.5f&s=%d", KEY, BUS_ID, f.la, f.lo, f.s);
  if (!live) snprintf(path + n, sizeof(path) - n, "&ago=%lu", (millis() - f.t) / 1000UL);
  else if (VOLT_PIN >= 0) snprintf(path + n, sizeof(path) - n, "&v=%.1f", analogRead(VOLT_PIN) * 3.3 / 4095.0 * 11.0);
  return httpGet(path);
}

void setup() {
  Serial.begin(115200);
  gpsSerial.begin(9600, SERIAL_8N1, GPS_RX, -1);
  modemSerial.begin(115200, SERIAL_8N1, MODEM_RX, MODEM_TX);
  modemOn();
  modem.restart();
  lastOk = millis();
}

void loop() {
  feedGps(1000);
  bool fix = gps.location.isValid() && gps.location.age() < 5000;
  unsigned long gap = (fix && gps.speed.kmph() > MOVING_KMPH) ? MOVE_MS : IDLE_MS;
  if (fix && millis() - lastSend >= gap) {
    lastSend = millis();
    Fix f = { (float)gps.location.lat(), (float)gps.location.lng(), (int)gps.speed.kmph(), millis() };
    if (sendFix(f, true)) {
      lastOk = millis();
      while (bufN > 0 && sendFix(buf[bufN - 1], false)) bufN--;      // network is back: empty the buffer, newest first
    } else {
      if (bufN == BUF) { memmove(buf, buf + 1, sizeof(Fix) * (BUF - 1)); bufN--; }   // full: drop the oldest
      buf[bufN++] = f;
    }
  }
  if (millis() - lastOk > 600000UL) ESP.restart();   // 10 min with nothing delivered: start clean
}

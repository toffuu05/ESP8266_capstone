#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <LittleFS.h>

// ============================================================
// CONFIGURATION
// ============================================================

namespace cfg {
  const char* AP_SSID = "ESP8266_Setup";
  const char* AP_PASS = "12345678";

  const unsigned long CONNECT_TIMEOUT_MS = 20000;
  const unsigned long READ_INTERVAL = 500;

  const int ANALOG_PIN = A0;
}

// ============================================================
// GLOBAL STATE
// ============================================================

ESP8266WebServer server(80);

namespace conn {
  bool connecting = false;
  unsigned long startedAt = 0;
  String lastError = "";
}

int sensorValue = 0;
unsigned long lastSensorRead = 0;

// ============================================================
// HELPERS
// ============================================================

const char* boolStr(bool value) {
  return value ? "true" : "false";
}

bool isOnline() {
  return WiFi.status() == WL_CONNECTED;
}

String jsonEscape(const String& s) {
  String out;

  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];

    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if ((uint8_t)c >= 0x20) {
      out += c;
    }
  }

  return out;
}

void sendJson(int code, const String& body) {
  server.sendHeader("Cache-Control", "no-store");
  server.send(code, "application/json", body);
}

void sendReply(int code, bool success, const String& message) {
  sendJson(
    code,
    String("{\"success\":") + boolStr(success) +
    ",\"message\":\"" + jsonEscape(message) + "\"}"
  );
}

// ============================================================
// ANALOG SENSOR
// ============================================================

void readAnalogSensor() {
  unsigned long now = millis();

  if (now - lastSensorRead >= cfg::READ_INTERVAL) {
    lastSensorRead = now;

    sensorValue = analogRead(cfg::ANALOG_PIN);
  }
}

// Returns the RAW ADC count only (0-1023).
// A raw count is not a gas concentration, so no percentage or PPM is
// reported here. Convert to PPM on the dashboard only after calibrating
// each sensor (R0 in clean air plus the datasheet curve).
void handleSensor() {
  readAnalogSensor();

  String json = "{";
  json += "\"sensor\":\"A0\",";
  json += "\"value\":" + String(sensorValue) + ",";
  json += "\"min\":0,";
  json += "\"max\":1023";
  json += "}";

  sendJson(200, json);
}

// ============================================================
// WIFI CONNECTION
// ============================================================

bool validateCredentials(
  const String& ssid,
  const String& pass,
  String& error
) {
  if (ssid.length() == 0) {
    error = "Network name is required.";
    return false;
  }

  if (pass.length() > 0 && pass.length() < 8) {
    error = "Password must be at least 8 characters.";
    return false;
  }

  return true;
}

void startConnect(const String& ssid, const String& pass) {
  conn::lastError = "";

  WiFi.disconnect(false);
  WiFi.begin(ssid.c_str(), pass.c_str());

  conn::connecting = true;
  conn::startedAt = millis();

  Serial.printf("Connecting to: %s\n", ssid.c_str());
}

void updateConnection() {
  if (!conn::connecting) return;

  if (isOnline()) {
    conn::connecting = false;
    conn::lastError = "";

    Serial.print("Connected. IP: ");
    Serial.println(WiFi.localIP());
  }

  else if (millis() - conn::startedAt > cfg::CONNECT_TIMEOUT_MS) {
    conn::connecting = false;

    conn::lastError =
      "Connection failed. Check Wi-Fi credentials.";

    WiFi.disconnect(false);

    Serial.println("Connection timeout.");
  }
}

// ============================================================
// WIFI API
// ============================================================

String buildStatusJson() {
  bool online = isOnline();

  String json = "{";

  json += "\"connected\":";
  json += boolStr(online);

  json += ",\"connecting\":";
  json += boolStr(conn::connecting);

  json += ",\"ssid\":\"";
  if (online) json += jsonEscape(WiFi.SSID());

  json += "\",\"staIP\":\"";
  if (online) json += WiFi.localIP().toString();

  json += "\",\"apIP\":\"";
  json += WiFi.softAPIP().toString();

  json += "\",\"rssi\":";
  json += String(online ? WiFi.RSSI() : 0);

  json += ",\"error\":\"";
  json += jsonEscape(conn::lastError);

  json += "\"}";

  return json;
}

String buildScanJson(int count) {
  String json = "{\"scanning\":false,\"networks\":[";

  for (int i = 0; i < count; i++) {
    if (i) json += ",";

    json += "{\"ssid\":\"";
    json += jsonEscape(WiFi.SSID(i));

    json += "\",\"rssi\":";
    json += String(WiFi.RSSI(i));

    json += ",\"secure\":";
    json += boolStr(WiFi.encryptionType(i) != ENC_TYPE_NONE);

    json += "}";
  }

  json += "]}";

  return json;
}

// ============================================================
// ROUTE HANDLERS
// ============================================================

void handleRoot() {
  server.sendHeader("Cache-Control", "no-store");

  server.sendHeader(
    "Location",
    isOnline() ? "/index.html" : "/setup.html"
  );

  server.send(302, "text/plain", "");
}

void handleStatus() {
  sendJson(200, buildStatusJson());
}

void handleScan() {
  int n = WiFi.scanComplete();

  if (n == WIFI_SCAN_FAILED) {
    WiFi.scanNetworks(true);
    n = WIFI_SCAN_RUNNING;
  }

  if (n == WIFI_SCAN_RUNNING) {
    sendJson(200, "{\"scanning\":true,\"networks\":[]}");
    return;
  }

  sendJson(200, buildScanJson(n));

  WiFi.scanDelete();
}

void handleConnect() {
  String ssid = server.arg("ssid");
  String pass = server.arg("password");

  ssid.trim();

  String error;

  if (!validateCredentials(ssid, pass, error)) {
    sendReply(400, false, error);
    return;
  }

  startConnect(ssid, pass);

  sendReply(200, true, "Connecting to Wi-Fi...");
}

// Browsers ask for this automatically; answer quietly instead of a 404
void handleFavicon() {
  server.send(204);
}

void handleNotFound() {
  server.send(404, "text/plain", "404: " + server.uri());
}

// ============================================================
// FILESYSTEM
// ============================================================

// Prints every file stored in LittleFS. If setup.html is missing from this
// list, the data/ folder was not uploaded (run "Upload Filesystem Image").
void listFiles() {
  Serial.println("Files in LittleFS:");

  Dir dir = LittleFS.openDir("/");
  int count = 0;

  while (dir.next()) {
    Serial.printf("  %s (%u bytes)\n",
                  dir.fileName().c_str(),
                  (unsigned)dir.fileSize());
    count++;
  }

  if (count == 0) {
    Serial.println("  (empty) Upload the data/ folder with Upload Filesystem Image.");
  }

  const char* required[] = {
    "/index.html", "/indexstyle.css", "/script.js", "/telemetry.js",
    "/setup.html", "/setup.css", "/setup.js"
  };

  for (const char* path : required) {
    if (!LittleFS.exists(path)) {
      Serial.printf("  MISSING: %s\n", path);
    }
  }
}

void mountFilesystem() {
  if (LittleFS.begin()) {
    Serial.println("LittleFS mounted successfully.");
    listFiles();
  } else {
    Serial.println("LittleFS mount failed.");
  }
}

// ============================================================
// WIFI INITIALIZATION
// ============================================================

void startWiFi() {
  WiFi.mode(WIFI_AP_STA);

  WiFi.softAP(cfg::AP_SSID, cfg::AP_PASS);

  WiFi.begin();

  Serial.println();
  Serial.println("Access Point started.");

  Serial.print("SSID: ");
  Serial.println(cfg::AP_SSID);

  Serial.print("AP IP: ");
  Serial.println(WiFi.softAPIP());
}

// ============================================================
// WEB SERVER
// ============================================================

void startServer() {
  server.on("/", HTTP_GET, handleRoot);

  server.on("/api/status", HTTP_GET, handleStatus);

  server.on("/api/scan", HTTP_GET, handleScan);

  server.on("/api/sensor", HTTP_GET, handleSensor);

  server.on("/connect", HTTP_POST, handleConnect);

  server.on("/favicon.ico", HTTP_GET, handleFavicon);

  server.serveStatic("/", LittleFS, "/", "no-cache");

  server.onNotFound(handleNotFound);

  server.begin();

  Serial.println("Web server started.");
}

// ============================================================
// SETUP
// ============================================================

void setup() {
  Serial.begin(115200);

  delay(500);

  Serial.println();
  Serial.println("================================");
  Serial.println(" ESP8266 ANALOG SENSOR MONITOR");
  Serial.println("================================");

  pinMode(cfg::ANALOG_PIN, INPUT);

  mountFilesystem();

  startWiFi();

  startServer();

  sensorValue = analogRead(A0);

  Serial.println("Analog monitoring ready.");
}

// ============================================================
// MAIN LOOP
// ============================================================

void loop() {
  server.handleClient();

  updateConnection();

  readAnalogSensor();
}

// Attendly RFID reader – Arduino Uno + MFRC522
// Prints one card UID per line (e.g. "A3 4F 12 9C") at 9600 baud for the Attendly website.
// The website decides present / late / unknown and stores it in the database.
// LEDs: green = registered card in the local list, red = not in the local list.
#include <SPI.h>
#include <MFRC522.h>

#define SS_PIN  10
#define RST_PIN 9
#define GREEN_LED 7
#define RED_LED   6

MFRC522 rfid(SS_PIN, RST_PIN);

// Registered cards (same as the prototype). Update to your card UIDs.
byte authorized[][4] = {
  {0xA3, 0x4F, 0x12, 0x9C},
  {0x5B, 0x21, 0xC7, 0x08}
};
const byte AUTH_COUNT = sizeof(authorized) / 4;

byte lastUid[10]; byte lastLen = 0; unsigned long lastTime = 0;

bool isAuthorized(byte *uid, byte len) {
  if (len != 4) return false;
  for (byte i = 0; i < AUTH_COUNT; i++) {
    bool match = true;
    for (byte j = 0; j < 4; j++) if (uid[j] != authorized[i][j]) { match = false; break; }
    if (match) return true;
  }
  return false;
}

void setup() {
  Serial.begin(9600);
  SPI.begin();
  rfid.PCD_Init();
  pinMode(GREEN_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  byte len = rfid.uid.size;

  // 3-second anti-duplicate lock for the same card
  bool same = (len == lastLen) && memcmp(rfid.uid.uidByte, lastUid, len) == 0;
  if (same && millis() - lastTime < 3000) { rfid.PICC_HaltA(); return; }
  memcpy(lastUid, rfid.uid.uidByte, len); lastLen = len; lastTime = millis();

  // Print UID as hex bytes separated by spaces, one card per line
  for (byte i = 0; i < len; i++) {
    if (rfid.uid.uidByte[i] < 0x10) Serial.print('0');
    Serial.print(rfid.uid.uidByte[i], HEX);
    if (i < len - 1) Serial.print(' ');
  }
  Serial.println();

  int led = isAuthorized(rfid.uid.uidByte, len) ? GREEN_LED : RED_LED;
  digitalWrite(led, HIGH); delay(800); digitalWrite(led, LOW);

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}

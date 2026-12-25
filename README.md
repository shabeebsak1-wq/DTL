# Attendly frontend

A no-build smart-attendance dashboard designed for an Arduino Uno + RFID reader.

## Run it

Open `index.html` in a browser for the visual demo. For Arduino Web Serial support, serve the directory locally (for example `python3 -m http.server 8080`) and open it in Chrome or Edge at `http://localhost:8080`.

## Arduino input contract

At 9600 baud, send a recognised student ID followed by a newline, e.g.:

```cpp
Serial.println("CS-2024-042");
```

Add IDs and student metadata to `students` in `app.js` until a backend/database is introduced. Click the live-scanner panel to simulate an RFID scan in demo mode.

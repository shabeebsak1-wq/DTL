ATTENDLY – RFID attendance website
==================================

FILES
  index.html            the website (open in Chrome or Edge)
  styles.css            design
  app.js                logic: login, database, Arduino connection, Excel export
  config.js             settings: admin Gmail, SAP link, Supabase keys
  config.example.js     template for config.js (config.js itself is not on GitHub)
  supabase_schema.sql   cloud database tables (run once in Supabase)
  attendly_reader.ino   Arduino Uno sketch that sends card UIDs to the website

FIRST RUN
  0. If there is no config.js in this folder, copy config.example.js to config.js and fill in your settings.
     The site cannot sign you in without it.
  1. Double-click start-attendly.command. It starts a local server and opens http://localhost:8080 in Chrome.
     (Keep the Terminal window open while you use the site. If macOS blocks it: right-click → Open.)
     Windows: double-click start-attendly-windows.bat
     Or in Terminal inside this folder:  python3 -m http.server 8080   then open http://localhost:8080
  2. Use Chrome or Edge (needed for the Arduino connection).
  3. Click "First time here? Create the admin password", enter shabeebsak1@gmail.com and choose a password.
     Only this Gmail can sign in.
  4. Learners → add each student (USN, name, card UID). Tap a card, then "Use last scan" to fill the UID.
  5. Overview → Manage connection → Connect Arduino Uno (9600 baud). Upload attendly_reader.ino first.

SAP FIORI
  "SAP Fiori" buttons open the RVEI Fiori launchpad.
  "Export & open SAP" downloads today's Excel sheet and opens Fiori in a new tab so you can upload it.

DATABASE
  Connected to the Supabase project "Attendly" in shabeebsak1-wq's Org (Mumbai). Data syncs across devices.
  Cloud (Supabase): create a project, run supabase_schema.sql in its SQL Editor, then paste the
  project URL and anon/publishable key into config.js. Create the admin password again on the login page.
  Turn on Realtime for the "attendance" table if you want several screens to update live.

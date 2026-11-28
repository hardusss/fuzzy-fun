// Adds to app.json what depends on the machine it is built on.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  // Push notifications need the Firebase config of the Android app (package
  // fun.fuzzy.app). Download it from the Firebase console and put it next to this
  // file; without it the app builds and runs, only without push notifications.
  if (fs.existsSync(path.join(__dirname, 'google-services.json'))) {
    config.android = { ...config.android, googleServicesFile: './google-services.json' };
  }
  return config;
};

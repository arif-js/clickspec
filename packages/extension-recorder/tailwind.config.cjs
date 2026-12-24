const { raditailPreset } = require('raditail/theme');

module.exports = {
  presets: [raditailPreset],
  content: ['./src/popup/**/*.{ts,tsx,html}', './node_modules/raditail/dist/**/*.{js,mjs}']
};

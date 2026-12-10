const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

module.exports = {
  PORT: Number(process.env.PORT) || 3000,
  DATA_DIR,
  DB_FILE: path.join(DATA_DIR, 'vibenite.db'),
  CACHE_DIR: path.join(DATA_DIR, 'cache'),
  // Season key: world-data markers (chests, floor loot, ...) are stored per season,
  // so starting a new season gives a clean slate while keeping old data.
  SEASON_KEY: process.env.SEASON_KEY || 'infinite-s1',
  SEASON_NAME: process.env.SEASON_NAME || 'Fortnite Infinite: Season 1',
  MAP_API: process.env.MAP_API || 'https://fortnite-api.com/v1/map',
  MAP_REFRESH_HOURS: Number(process.env.MAP_REFRESH_HOURS) || 6,
  SESSION_DAYS: 30,
  // Map image is 2048x2048. World (cm) -> image px calibration, fitted against the
  // labelled map from fortnite-api.com. Override if a future map shifts.
  MAP_SIZE: 2048,
  CAL: {
    scale: Number(process.env.MAP_CAL_SCALE) || 0.006610, // px per world unit
    offsetX: Number(process.env.MAP_CAL_OX) || 978,
    offsetY: Number(process.env.MAP_CAL_OY) || 1018,
  },
  // Usernames listed here (comma separated) are admins. The first account ever created is also an admin.
  ADMINS: (process.env.ADMINS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  SECURE_COOKIES: process.env.SECURE_COOKIES === '1',
};

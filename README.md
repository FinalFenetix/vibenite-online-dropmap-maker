# Vibenite Drop Maps

A collaborative Fortnite drop-map planner for you and your squad. It uses the **live map of the current season** (Fortnite Infinite: Season 1). Draw drop spots, loot paths and rotations together in real time, map chest and loot spawns, and compare drop spots with heatmaps.

![](https://fortnite-api.com/images/map.png)

## Features

**Map**
- Live map image and every POI/landmark from [fortnite-api.com](https://fortnite-api.com). It refreshes every 6 hours, so it updates by itself when the season changes.
- POI and landmark labels, an A1–J10 grid, and a toggle for the official labelled map.
- Live coordinate readout showing the grid square and distance to the nearest POI, in metres.

**Drawing** (every shape is translucent)
- Select/move, pen, line, arrow, **loot path** (numbered waypoints with total distance), area/polygon, rectangle, circle, text, pins (12 icons), **battle bus route**, measure, eraser and ping.
- Colours, width, dash/dot, fill and opacity, font size, and arrowheads on paths.
- Reshape with vertex handles: drag a midpoint to add a point, right-click a point to remove it.
- Labels on any shape, a layer list (rename, hide, lock, drag to reorder), bring to front and send to back.
- Undo/redo, copy/paste (works across maps), duplicate, box-select, nudge with the arrow keys, Shift-snapping to 15°/squares.
- Select an area to see its size and **what spawns inside it** (chests, loot score, materials…).

**Spawn data & heatmaps**
- 24 marker types: chests, rare chests, vaults, floor loot, ammo boxes, llamas, supply drops, launch pads, rifts, ziplines, vehicles, wood/stone/metal farms, coolers, forageables, fishing, campfires, vending machines, upgrade benches, reboot vans, NPCs, quest items.
- Shared by everyone on your site and stored **per season**. Anyone signed in can add markers ("Edit spawn data"). You can move or delete your own; admins can change any.
- Heatmaps: all loot (weighted), chests, floor loot, ammo, all materials, wood, stone, metal, mobility, healing, services. Radius, blur and saturation are adjustable.
- **Drop-spot analyser**: ranks every POI by loot, chests, floor loot, ammo, materials, mobility and healing within a radius you choose.
- Import/export as JSON or CSV (`type,x,y,label,notes`, where x/y are map pixels from 0 to 2048).

**Collaboration & sharing**
- Accounts with a username and password (no email needed).
- Live editing over WebSockets, with cursors and names, shapes appearing as they're drawn, a presence list, **follow mode** (click an avatar), pings (Alt+click) and in-map chat.
- Sharing settings: private, anyone with the link (view or edit), or public in the Community gallery. You can also invite people by username as viewers or editors, and reset the share link.
- Dashboard: My maps, Shared with me, Favourites and Community, with search, sorting and auto-generated thumbnails.
- Version history (named snapshots, restore), duplicating a map ("make a copy" for view-only users), PNG export up to 4096 px, and JSON import/export.
- **Explore** mode (`/explore`) works without an account: a scratch pad saved in your browser that you can turn into a real map later.

Press **?** in the editor for all keyboard shortcuts.

## Run it

Requires **Node.js 22.13+**, which has the built-in SQLite the app uses. No other database or native modules are needed.

```bash
npm install
npm start
# → http://localhost:3000
```

**The first account you create becomes an admin.**

### Configuration (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` | Where the SQLite DB and cached map images live. **Must be persistent storage.** |
| `ADMINS` | | Comma-separated usernames that are always admins |
| `SECURE_COOKIES` | | Set to `1` when serving over HTTPS |
| `SEASON_KEY` / `SEASON_NAME` | `infinite-s1` / `Fortnite Infinite: Season 1` | Change both when a new season starts: spawn data is kept per season key, so you get a clean slate and old data stays stored |
| `MAP_CAL_SCALE`, `MAP_CAL_OX`, `MAP_CAL_OY` | fitted for this season | Calibration from world coordinates to map pixels for POIs, in case a future map shifts |

### Deploy

It's a single Node process with a SQLite file, so any host with a persistent disk works:

- **Docker**: `docker build -t vibenite . && docker run -p 3000:3000 -v vibenite-data:/data -e SECURE_COOKIES=1 vibenite`
- **Railway / Render / Fly.io**: deploy the repo (or the Dockerfile), attach a volume mounted at `/data`, and set `DATA_DIR=/data` and `SECURE_COOKIES=1`.

WebSockets must be allowed. They are on the hosts above.

## How it's built

- `server/`: Express + Socket.IO + `node:sqlite`.
  - `api.js`: REST (auth, maps, sharing, snapshots, markers)
  - `realtime.js`: live ops, presence, cursors, chat
  - `maps.js`: access control, shape validation, debounced persistence
  - `mapdata.js`: fetches and caches the live map from fortnite-api.com
- `public/`: no build step; plain ES modules with [Leaflet](https://leafletjs.com) (`CRS.Simple` over the 2048 px map) and [leaflet.heat](https://github.com/Leaflet/Leaflet.heat).
  - `js/editor/`: map view, shapes, tools, ops (undo/redo), world data, collaboration, sidebar, dialogs, PNG export
  - `data/catalog.json`: marker types, colours, loot weights and heatmap definitions. Edit it to add new types.

Fortnite is a trademark of Epic Games. This project is not affiliated with Epic Games. Map imagery and POI data come from fortnite-api.com.

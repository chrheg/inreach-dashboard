# InReach Live Stats

> **[github.com/chrheg/inreach-dashboard](https://github.com/chrheg/inreach-dashboard)**

A web app that monitors Garmin MapShare/Explore shared tracking pages and displays advanced statistics about movement, elevation, weather, and more.

## Features

- **Live tracking status** — shows if the person is currently moving or stopped
- **Interactive map** — track colored by movement state with pulsing latest-position marker
- **Elevation profile** — chart showing elevation over distance, color-coded by movement
- **Speed chart** — velocity over distance with map-synced tooltip
- **Weather** — current temperature, conditions, humidity, and wind at the tracker's position
- **Location** — reverse-geocoded place name
- **Sunrise/Sunset** — times at the tracker's location
- **Compass** — current heading visualization
- **Summary stats** — distance, pace, elapsed time, elevation gain/loss, break count, and more
- **Records** — longest moving stretch and longest break
- **Activity timeline** — chronological list of moving/stopped segments
- **Auto-refresh** — polls for new data every 2 minutes

## Setup

```bash
npm install
```

## Usage

```bash
# Development
npm run dev

# Production build
npm run build

# Deploy to Cloudflare Workers
npm run deploy
```

Open http://localhost:4321 and enter a Garmin Share ID.

You can also pass the ID via URL: `http://localhost:4321/?id=YOUR_SHARE_ID`

### Finding your Share ID

1. Open your Garmin MapShare or Explore tracking link
2. Look at the URL — it will look like: `share.explore.garmin.com/XXXXX`
3. The code at the end is your Share ID

## Tech Stack

- [Astro 5](https://astro.build/) with SSR (Cloudflare Workers)
- [Tailwind CSS](https://tailwindcss.com/)
- [Leaflet](https://leafletjs.com/) for maps
- [Open-Meteo](https://open-meteo.com/) for weather data
- [Nominatim](https://nominatim.openstreetmap.org/) for reverse geocoding

## License

MIT

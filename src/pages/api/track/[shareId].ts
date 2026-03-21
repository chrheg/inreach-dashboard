import type { APIRoute } from "astro";
import { XMLParser } from "fast-xml-parser";

export const prerender = false;

const MOVING_THRESHOLD = 0.5; // km/h

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  isArray: (name) => name === "Placemark" || name === "Data",
});

export const GET: APIRoute = async ({ params, url }) => {
  const { shareId } = params;
  const d1 = url.searchParams.get("d1");
  const d2 = url.searchParams.get("d2");

  let feedUrl = `https://eur-share.explore.garmin.com/Feed/Share/${encodeURIComponent(shareId!)}`;
  const feedParams = new URLSearchParams();
  if (d1) feedParams.set("d1", d1);
  if (d2) feedParams.set("d2", d2);
  if (feedParams.toString()) feedUrl += `?${feedParams}`;

  try {
    const response = await fetch(feedUrl);
    if (!response.ok) {
      return json({ error: "Failed to fetch Garmin feed" }, response.status);
    }

    const kml = await response.text();
    const parsed = parser.parse(kml);

    const folder = parsed?.kml?.Document?.Folder;
    if (!folder) {
      return json({ points: [], segments: [] });
    }

    const placemarks: any[] = folder.Placemark || [];

    const points: any[] = [];

    for (const pm of placemarks) {
      if (pm.LineString) continue;
      if (!pm.Point) continue;

      const timestamp = pm.TimeStamp?.when;
      if (!timestamp) continue;

      const extData: Record<string, string> = {};
      const dataEntries = pm.ExtendedData?.Data;
      if (dataEntries) {
        for (const d of dataEntries) {
          extData[d["@_name"]] = String(d.value ?? "");
        }
      }

      const coords = String(pm.Point.coordinates).split(",").map(Number);
      const velocity = parseFloat(extData["Velocity"]) || 0;
      const elevation = parseFloat(extData["Elevation"]) || (coords?.[2] ?? 0);

      points.push({
        id: extData["Id"] || null,
        timestamp,
        time: new Date(timestamp).getTime(),
        lat: coords?.[1] ?? parseFloat(extData["Latitude"]) ?? 0,
        lng: coords?.[0] ?? parseFloat(extData["Longitude"]) ?? 0,
        elevation,
        velocity,
        course: parseFloat(extData["Course"]) || 0,
        name: extData["Name"] || null,
        mapDisplayName: extData["Map Display Name"] || null,
        deviceType: extData["Device Type"] || null,
        imei: extData["IMEI"] || null,
        event: extData["Event"] || null,
        text: extData["Text"] || null,
        emergency: extData["In Emergency"] === "True",
        validGpsFix: extData["Valid GPS Fix"] === "True",
      });
    }

    points.sort((a, b) => a.time - b.time);

    // Add cumulative distance
    let cumDist = 0;
    for (let i = 0; i < points.length; i++) {
      if (i > 0) {
        cumDist += haversine(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
      }
      points[i].distance = Math.round(cumDist * 100) / 100;
    }

    // Add grade/slope between points (% incline)
    for (let i = 0; i < points.length; i++) {
      if (i === 0) {
        points[i].grade = 0;
      } else {
        const horizDist = haversine(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng) * 1000; // meters
        const elevDiff = points[i].elevation - points[i - 1].elevation;
        points[i].grade = horizDist > 10 ? Math.round((elevDiff / horizDist) * 1000) / 10 : 0; // % with 1 decimal
      }
    }

    // Build movement segments
    const segments: any[] = [];
    let current: any = null;

    for (const pt of points) {
      const moving = pt.velocity > MOVING_THRESHOLD;
      if (!current || current.moving !== moving) {
        if (current) {
          current.endTime = pt.timestamp;
          current.endLat = pt.lat;
          current.endLng = pt.lng;
          current.endDistance = pt.distance;
        }
        current = {
          moving,
          startTime: pt.timestamp,
          endTime: pt.timestamp,
          startLat: pt.lat,
          startLng: pt.lng,
          endLat: pt.lat,
          endLng: pt.lng,
          startDistance: pt.distance,
          endDistance: pt.distance,
          maxVelocity: pt.velocity,
          avgVelocity: pt.velocity,
          pointCount: 1,
        };
        segments.push(current);
      } else {
        current.endTime = pt.timestamp;
        current.endLat = pt.lat;
        current.endLng = pt.lng;
        current.endDistance = pt.distance;
        current.maxVelocity = Math.max(current.maxVelocity, pt.velocity);
        current.avgVelocity =
          (current.avgVelocity * current.pointCount + pt.velocity) / (current.pointCount + 1);
        current.pointCount++;
      }
    }

    const latest = points[points.length - 1] || null;
    const first = points[0] || null;

    // Compute stats
    const movingPoints = points.filter((p) => p.velocity > MOVING_THRESHOLD);
    const totalDistance = cumDist;
    const maxElevation = points.length ? Math.max(...points.map((p) => p.elevation)) : 0;
    const minElevation = points.length ? Math.min(...points.map((p) => p.elevation)) : 0;
    const maxVelocity = points.length ? Math.max(...points.map((p) => p.velocity)) : 0;
    const elevGain = computeElevationGain(points);
    const elevLoss = computeElevationLoss(points);
    const movingTime = computeSegmentTime(segments, true);
    const stoppedTime = computeSegmentTime(segments, false);
    const elapsedTime = first && latest ? latest.time - first.time : 0;
    const straightLineDistance = first && latest ? haversine(first.lat, first.lng, latest.lat, latest.lng) : 0;
    const movingSegments = segments.filter((s) => s.moving);
    const stoppedSegments = segments.filter((s) => !s.moving);
    const longestMoving = findLongestSegment(movingSegments);
    const longestBreak = findLongestSegment(stoppedSegments);
    const grades = points.map((p) => p.grade);
    const maxGrade = points.length ? Math.max(...grades) : 0;
    const minGrade = points.length ? Math.min(...grades) : 0; // steepest downhill
    const avgGrade = points.length > 1
      ? Math.round(grades.slice(1).reduce((s: number, g: number) => s + Math.abs(g), 0) / (points.length - 1) * 10) / 10
      : 0;
    const pace = movingTime > 0 && totalDistance > 0 ? (movingTime / 60000) / totalDistance : 0; // min/km

    // Fetch external data for latest position
    let weather = null;
    let location = null;
    let sun = null;

    if (latest) {
      const [weatherData, locationData] = await Promise.all([
        fetchWeather(latest.lat, latest.lng).catch(() => null),
        fetchLocation(latest.lat, latest.lng).catch(() => null),
      ]);
      weather = weatherData;
      if (locationData) {
        location = locationData;
      }
      if (weatherData) {
        sun = { sunrise: weatherData.sunrise, sunset: weatherData.sunset };
      }
    }

    return json({
      name: points.find((p) => p.name)?.name || null,
      deviceType: points.find((p) => p.deviceType)?.deviceType || null,
      pointCount: points.length,
      latest,
      first,
      movingThreshold: MOVING_THRESHOLD,
      currentlyMoving: latest ? latest.velocity > MOVING_THRESHOLD : null,
      weather,
      location,
      sun,
      stats: {
        totalDistance: Math.round(totalDistance * 100) / 100,
        straightLineDistance: Math.round(straightLineDistance * 100) / 100,
        maxVelocity,
        avgMovingVelocity: movingPoints.length
          ? movingPoints.reduce((s, p) => s + p.velocity, 0) / movingPoints.length
          : 0,
        pace: Math.round(pace * 100) / 100,
        maxElevation,
        minElevation,
        elevationGain: elevGain,
        elevationLoss: elevLoss,
        movingTime,
        stoppedTime,
        elapsedTime,
        breakCount: stoppedSegments.length,
        avgBreakTime: computeAvgBreakTime(segments),
        longestMoving,
        longestBreak,
        maxGrade,
        minGrade,
        avgGrade,
      },
      points,
      segments,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return json({ error: message }, 500);
  }
};

function json(data: any, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ── External APIs ──

async function fetchWeather(lat: number, lng: number) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m&daily=sunrise,sunset&timezone=auto&forecast_days=1`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  const c = data.current;
  return {
    temperature: c.temperature_2m,
    apparentTemperature: c.apparent_temperature,
    humidity: c.relative_humidity_2m,
    weatherCode: c.weather_code,
    weatherDescription: weatherCodeToText(c.weather_code),
    windSpeed: c.wind_speed_10m,
    windDirection: c.wind_direction_10m,
    sunrise: data.daily?.sunrise?.[0] || null,
    sunset: data.daily?.sunset?.[0] || null,
  };
}

async function fetchLocation(lat: number, lng: number) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=12&addressdetails=1`;
  const res = await fetch(url, {
    headers: { "User-Agent": "InReachLiveStats/1.0" },
  });
  if (!res.ok) return null;
  const data = await res.json();
  const a = data.address || {};
  return {
    displayName: data.display_name || null,
    city: a.city || a.town || a.village || a.hamlet || null,
    county: a.county || null,
    state: a.state || null,
    country: a.country || null,
    countryCode: (a.country_code || "").toUpperCase(),
    short: [a.city || a.town || a.village || a.hamlet, a.state || a.county, a.country]
      .filter(Boolean)
      .join(", "),
  };
}

function weatherCodeToText(code: number): string {
  const codes: Record<number, string> = {
    0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Foggy", 48: "Depositing rime fog",
    51: "Light drizzle", 53: "Moderate drizzle", 55: "Dense drizzle",
    61: "Slight rain", 63: "Moderate rain", 65: "Heavy rain",
    66: "Light freezing rain", 67: "Heavy freezing rain",
    71: "Slight snow", 73: "Moderate snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Slight rain showers", 81: "Moderate rain showers", 82: "Violent rain showers",
    85: "Slight snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Thunderstorm with slight hail", 99: "Thunderstorm with heavy hail",
  };
  return codes[code] || "Unknown";
}

// ── Computation helpers ──

function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeElevationGain(points: any[]): number {
  let gain = 0;
  for (let i = 1; i < points.length; i++) {
    const diff = points[i].elevation - points[i - 1].elevation;
    if (diff > 0) gain += diff;
  }
  return Math.round(gain);
}

function computeElevationLoss(points: any[]): number {
  let loss = 0;
  for (let i = 1; i < points.length; i++) {
    const diff = points[i].elevation - points[i - 1].elevation;
    if (diff < 0) loss += Math.abs(diff);
  }
  return Math.round(loss);
}

function computeSegmentTime(segments: any[], moving: boolean): number {
  return segments
    .filter((s) => s.moving === moving)
    .reduce((sum, s) => sum + (new Date(s.endTime).getTime() - new Date(s.startTime).getTime()), 0);
}

function computeAvgBreakTime(segments: any[]): number {
  const breaks = segments.filter((s) => !s.moving);
  if (!breaks.length) return 0;
  const total = breaks.reduce((sum, s) => sum + (new Date(s.endTime).getTime() - new Date(s.startTime).getTime()), 0);
  return Math.round(total / breaks.length);
}

function findLongestSegment(segs: any[]): any | null {
  if (!segs.length) return null;
  let longest = segs[0];
  let maxDur = 0;
  for (const s of segs) {
    const dur = new Date(s.endTime).getTime() - new Date(s.startTime).getTime();
    if (dur > maxDur) {
      maxDur = dur;
      longest = s;
    }
  }
  return {
    ...longest,
    duration: maxDur,
    distance: Math.round(((longest.endDistance || 0) - (longest.startDistance || 0)) * 100) / 100,
  };
}

// googleExtendedTools.js — Extended Google API tools for fleet agents
// Maps, Geocoding, Directions, Places, Vision, Custom Search, Address Validation,
// Weather, Solar, Air Quality, Pollen, Cloud Storage, Slides, Tasks, Contacts
"use strict";

const { google } = require("googleapis");
const https = require("https");
const fs = require("fs");
const path = require("path");

function MAPS_API_KEY() { return process.env.GOOGLE_MAPS_API_KEY || ""; }

function httpGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => {
        try { resolve(JSON.parse(data)); } catch (e) { resolve({ raw: data }); }
      });
    }).on("error", reject);
  });
}

function httpPost(url, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const headers = { "Content-Type": "application/json", ...(extraHeaders || {}) };
    const req = https.request({
      hostname: u.hostname, path: u.pathname + u.search, method: "POST", headers,
    }, (res) => {
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (e) { resolve({ raw: data }); } });
    });
    req.on("error", reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

function getAgentAuth(agentId) {
  return require("/root/rag/agents/" + agentId + "/google_auth/googleClient.js");
}

const EXTENDED_TOOL_DEFS = [

  // -- GEOCODING --
  {
    name: "maps_geocode",
    description: "Convert an address to lat/lng coordinates, or reverse-geocode coordinates to an address.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        address: { type: "string", description: "Address to geocode (forward). Omit if using latlng." },
        latlng: { type: "string", description: "Lat,lng for reverse geocode (e.g. 42.7495,140.2310). Omit if using address." },
      },
      required: [],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const q = params.address
        ? "address=" + encodeURIComponent(params.address)
        : "latlng=" + encodeURIComponent(params.latlng);
      const data = await httpGet("https://maps.googleapis.com/maps/api/geocode/json?" + q + "&key=" + MAPS_API_KEY());
      if (data.status !== "OK") return { error: data.status, error_message: data.error_message };
      return { results: data.results.slice(0, 3).map(r => ({
        formatted_address: r.formatted_address,
        lat: r.geometry.location.lat,
        lng: r.geometry.location.lng,
        place_id: r.place_id,
        types: r.types,
      })) };
    },
  },

  // -- DIRECTIONS --
  {
    name: "maps_directions",
    description: "Get driving/walking/transit directions between two points. Returns route summary, distance, duration, and step-by-step directions.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        origin: { type: "string", description: "Start address or lat,lng" },
        destination: { type: "string", description: "End address or lat,lng" },
        mode: { type: "string", description: "Travel mode: driving, walking, bicycling, transit. Default: driving." },
        departure_time: { type: "string", description: "ISO datetime or now for traffic-aware routing" },
      },
      required: ["origin", "destination"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const mode = params.mode || "driving";
      let url = "https://maps.googleapis.com/maps/api/directions/json?origin=" + encodeURIComponent(params.origin) + "&destination=" + encodeURIComponent(params.destination) + "&mode=" + mode + "&key=" + MAPS_API_KEY();
      if (params.departure_time) {
        const dt = params.departure_time === "now" ? "now" : String(Math.floor(new Date(params.departure_time).getTime() / 1000));
        url += "&departure_time=" + dt;
      }
      const data = await httpGet(url);
      if (data.status !== "OK") return { error: data.status, error_message: data.error_message };
      const route = data.routes[0];
      const leg = route.legs[0];
      return {
        summary: route.summary,
        distance: leg.distance.text,
        duration: leg.duration.text,
        duration_in_traffic: leg.duration_in_traffic ? leg.duration_in_traffic.text : null,
        start_address: leg.start_address,
        end_address: leg.end_address,
        steps: leg.steps.slice(0, 20).map(s => ({
          instruction: s.html_instructions ? s.html_instructions.replace(/<[^>]+>/g, "") : "",
          distance: s.distance.text,
          duration: s.duration.text,
        })),
      };
    },
  },

  // -- DISTANCE MATRIX --
  {
    name: "maps_distance_matrix",
    description: "Get travel distance and time between multiple origins and destinations in a single call.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        origins: { type: "string", description: "Pipe-separated origins, e.g. Tokyo|Osaka" },
        destinations: { type: "string", description: "Pipe-separated destinations" },
        mode: { type: "string", description: "driving, walking, bicycling, transit. Default: driving." },
      },
      required: ["origins", "destinations"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const mode = params.mode || "driving";
      const url = "https://maps.googleapis.com/maps/api/distancematrix/json?origins=" + encodeURIComponent(params.origins) + "&destinations=" + encodeURIComponent(params.destinations) + "&mode=" + mode + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.status !== "OK") return { error: data.status };
      return {
        origin_addresses: data.origin_addresses,
        destination_addresses: data.destination_addresses,
        rows: data.rows.map(r => ({
          elements: r.elements.map(e => ({
            status: e.status,
            distance: e.distance ? e.distance.text : null,
            duration: e.duration ? e.duration.text : null,
          })),
        })),
      };
    },
  },

  // -- PLACES SEARCH --
  {
    name: "maps_places_search",
    description: "Search for places (restaurants, hotels, landmarks, etc.) near a location or by text query.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text search query, e.g. ski resorts near Rusutsu" },
        location: { type: "string", description: "Optional lat,lng to bias results" },
        radius: { type: "number", description: "Search radius in meters (max 50000)" },
        type: { type: "string", description: "Place type filter, e.g. restaurant, hotel, hospital, school" },
      },
      required: ["query"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      let url = "https://maps.googleapis.com/maps/api/place/textsearch/json?query=" + encodeURIComponent(params.query) + "&key=" + MAPS_API_KEY();
      if (params.location) url += "&location=" + params.location;
      if (params.radius) url += "&radius=" + params.radius;
      if (params.type) url += "&type=" + params.type;
      const data = await httpGet(url);
      if (data.status !== "OK" && data.status !== "ZERO_RESULTS") return { error: data.status, error_message: data.error_message };
      return {
        results: (data.results || []).slice(0, 10).map(p => ({
          name: p.name,
          address: p.formatted_address,
          lat: p.geometry.location.lat,
          lng: p.geometry.location.lng,
          rating: p.rating,
          user_ratings_total: p.user_ratings_total,
          types: p.types,
          place_id: p.place_id,
          open_now: p.opening_hours ? p.opening_hours.open_now : null,
        })),
      };
    },
  },

  // -- PLACE DETAILS --
  {
    name: "maps_place_details",
    description: "Get detailed info about a specific place by place_id: reviews, hours, phone, website, photos.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        place_id: { type: "string", description: "Google place_id from a places search result" },
      },
      required: ["place_id"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const fields = "name,formatted_address,geometry,rating,user_ratings_total,formatted_phone_number,website,opening_hours,reviews,price_level,types,url";
      const url = "https://maps.googleapis.com/maps/api/place/details/json?place_id=" + params.place_id + "&fields=" + fields + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.status !== "OK") return { error: data.status };
      const r = data.result;
      return {
        name: r.name,
        address: r.formatted_address,
        lat: r.geometry.location.lat,
        lng: r.geometry.location.lng,
        phone: r.formatted_phone_number,
        website: r.website,
        google_maps_url: r.url,
        rating: r.rating,
        total_ratings: r.user_ratings_total,
        price_level: r.price_level,
        types: r.types,
        hours: r.opening_hours ? r.opening_hours.weekday_text : null,
        reviews: (r.reviews || []).slice(0, 5).map(rv => ({
          author: rv.author_name,
          rating: rv.rating,
          text: rv.text ? rv.text.substring(0, 200) : "",
          time: rv.relative_time_description,
        })),
      };
    },
  },

  // -- ELEVATION --
  {
    name: "maps_elevation",
    description: "Get elevation data for one or more locations. Useful for terrain analysis.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        locations: { type: "string", description: "Pipe-separated lat,lng pairs, e.g. 42.7495,140.2310|42.8625,140.6988" },
      },
      required: ["locations"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const url = "https://maps.googleapis.com/maps/api/elevation/json?locations=" + encodeURIComponent(params.locations) + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.status !== "OK") return { error: data.status };
      return {
        results: data.results.map(r => ({
          lat: r.location.lat,
          lng: r.location.lng,
          elevation_m: Math.round(r.elevation * 10) / 10,
          resolution_m: Math.round(r.resolution * 10) / 10,
        })),
      };
    },
  },

  // -- TIME ZONE --
  {
    name: "maps_timezone",
    description: "Get the time zone for a location. Returns zone name, UTC offset, and DST offset.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        location: { type: "string", description: "lat,lng e.g. 42.7495,140.2310" },
        timestamp: { type: "number", description: "Unix timestamp (seconds). Default: now." },
      },
      required: ["location"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const ts = params.timestamp || Math.floor(Date.now() / 1000);
      const url = "https://maps.googleapis.com/maps/api/timezone/json?location=" + params.location + "&timestamp=" + ts + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.status !== "OK") return { error: data.status };
      return {
        timeZoneId: data.timeZoneId,
        timeZoneName: data.timeZoneName,
        rawOffset_hours: data.rawOffset / 3600,
        dstOffset_hours: data.dstOffset / 3600,
      };
    },
  },

  // -- ADDRESS VALIDATION --
  {
    name: "maps_validate_address",
    description: "Validate and standardize a postal address. Returns corrected components, deliverability verdict, and geocode.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        address: { type: "string", description: "Full address to validate" },
        region_code: { type: "string", description: "ISO 3166-1 alpha-2 country code, e.g. JP, US, HK. Default: JP" },
      },
      required: ["address"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const body = { address: { addressLines: [params.address], regionCode: params.region_code || "JP" } };
      const url = "https://addressvalidation.googleapis.com/v1:validateAddress?key=" + MAPS_API_KEY();
      const data = await httpPost(url, body);
      if (data.error) return { error: data.error.message || JSON.stringify(data.error) };
      const result = data.result || {};
      const verdict = result.verdict || {};
      const addr = result.address || {};
      const geo = result.geocode || {};
      return {
        formatted_address: addr.formattedAddress,
        verdict: {
          inputGranularity: verdict.inputGranularity,
          validationGranularity: verdict.validationGranularity,
          addressComplete: verdict.addressComplete,
          hasInferredComponents: verdict.hasInferredComponents,
        },
        location: geo.location || null,
        components: (addr.addressComponents || []).map(c => ({
          type: c.componentType,
          text: c.componentName ? c.componentName.text : "",
          confirmed: c.confirmationLevel,
        })),
      };
    },
  },

  // -- CLOUD VISION: IMAGE ANALYSIS --
  {
    name: "vision_analyze_image",
    description: "Analyze an image using Google Cloud Vision. Detects labels, text (OCR), faces, landmarks, logos, objects. Pass a public URL or GCS URI.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        image_url: { type: "string", description: "Public URL of the image to analyze" },
        image_gcs: { type: "string", description: "GCS URI (gs://bucket/path) as alternative to URL" },
        features: { type: "string", description: "Comma-separated: LABEL_DETECTION,TEXT_DETECTION,FACE_DETECTION,LANDMARK_DETECTION,LOGO_DETECTION,OBJECT_LOCALIZATION,SAFE_SEARCH_DETECTION,IMAGE_PROPERTIES. Default: LABEL_DETECTION,TEXT_DETECTION,OBJECT_LOCALIZATION" },
      },
      required: [],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "API key not set" };
      const featureList = (params.features || "LABEL_DETECTION,TEXT_DETECTION,OBJECT_LOCALIZATION").split(",").map(f => ({ type: f.trim() }));
      const image = params.image_gcs ? { source: { gcsImageUri: params.image_gcs } } : { source: { imageUri: params.image_url } };
      if (!params.image_url && !params.image_gcs) return { error: "Provide image_url or image_gcs" };
      const body = { requests: [{ image: image, features: featureList }] };
      const url = "https://vision.googleapis.com/v1/images:annotate?key=" + MAPS_API_KEY();
      const data = await httpPost(url, body);
      if (data.error) return { error: data.error.message };
      const resp = (data.responses || [])[0] || {};
      const result = {};
      if (resp.labelAnnotations) result.labels = resp.labelAnnotations.slice(0, 10).map(l => ({ description: l.description, score: Math.round(l.score * 100) + "%" }));
      if (resp.textAnnotations) result.text = resp.textAnnotations[0] ? resp.textAnnotations[0].description.substring(0, 2000) : "";
      if (resp.faceAnnotations) result.faces = resp.faceAnnotations.length;
      if (resp.landmarkAnnotations) result.landmarks = resp.landmarkAnnotations.map(l => ({ name: l.description, score: Math.round(l.score * 100) + "%" }));
      if (resp.logoAnnotations) result.logos = resp.logoAnnotations.map(l => ({ name: l.description, score: Math.round(l.score * 100) + "%" }));
      if (resp.localizedObjectAnnotations) result.objects = resp.localizedObjectAnnotations.slice(0, 10).map(o => ({ name: o.name, score: Math.round(o.score * 100) + "%" }));
      if (resp.safeSearchAnnotation) result.safe_search = resp.safeSearchAnnotation;
      if (resp.imagePropertiesAnnotation) {
        const colors = resp.imagePropertiesAnnotation.dominantColors.colors.slice(0, 5);
        result.dominant_colors = colors.map(c => ({ r: c.color.red || 0, g: c.color.green || 0, b: c.color.blue || 0, score: Math.round(c.score * 100) + "%" }));
      }
      if (resp.error) result.error = resp.error.message;
      return result;
    },
  },

  // -- CUSTOM SEARCH --
  {
    name: "google_custom_search",
    description: "Search the web using Google Custom Search API. Returns titles, snippets, and URLs.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        num: { type: "number", description: "Number of results (1-10, default 5)" },
        site: { type: "string", description: "Restrict to a specific site, e.g. reddit.com" },
      },
      required: ["query"],
    },
    handler: async (params) => {
      const cx = process.env.GOOGLE_CSE_ID;
      if (!MAPS_API_KEY() || !cx) return { error: "GOOGLE_MAPS_API_KEY and GOOGLE_CSE_ID must be set" };
      const num = Math.min(params.num || 5, 10);
      let q = params.query;
      if (params.site) q += " site:" + params.site;
      const url = "https://www.googleapis.com/customsearch/v1?q=" + encodeURIComponent(q) + "&num=" + num + "&cx=" + cx + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.error) return { error: data.error.message };
      return {
        total_results: data.searchInformation ? data.searchInformation.totalResults : "0",
        results: (data.items || []).map(i => ({
          title: i.title,
          url: i.link,
          snippet: i.snippet,
          domain: i.displayLink,
        })),
      };
    },
  },

  // -- ROUTES API (new) --
  {
    name: "maps_routes",
    description: "Compute routes using the new Google Routes API. Supports traffic-aware routing, toll info, fuel-efficient routes.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        origin: { type: "string", description: "Origin address or lat,lng" },
        destination: { type: "string", description: "Destination address or lat,lng" },
        travel_mode: { type: "string", description: "DRIVE, BICYCLE, WALK, TWO_WHEELER, TRANSIT. Default: DRIVE" },
        routing_preference: { type: "string", description: "TRAFFIC_UNAWARE, TRAFFIC_AWARE, TRAFFIC_AWARE_OPTIMAL. Default: TRAFFIC_AWARE" },
        compute_alternatives: { type: "boolean", description: "Return alternative routes. Default: false" },
      },
      required: ["origin", "destination"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      function parseWaypoint(s) {
        const parts = s.split(",");
        if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
          return { location: { latLng: { latitude: parseFloat(parts[0]), longitude: parseFloat(parts[1]) } } };
        }
        return { address: s };
      }
      const body = {
        origin: parseWaypoint(params.origin),
        destination: parseWaypoint(params.destination),
        travelMode: params.travel_mode || "DRIVE",
        routingPreference: params.routing_preference || "TRAFFIC_AWARE",
        computeAlternativeRoutes: params.compute_alternatives || false,
      };
      const url = "https://routes.googleapis.com/directions/v2:computeRoutes?key=" + MAPS_API_KEY();
      const extraHeaders = {
        "X-Goog-FieldMask": "routes.duration,routes.distanceMeters,routes.polyline,routes.legs.steps.navigationInstruction,routes.travelAdvisory,routes.routeLabels",
      };
      const data = await httpPost(url, body, extraHeaders);
      if (data.error) return { error: data.error.message || JSON.stringify(data.error) };
      return {
        routes: (data.routes || []).map(r => ({
          distance_km: r.distanceMeters ? (r.distanceMeters / 1000).toFixed(1) + " km" : null,
          duration: r.duration,
          labels: r.routeLabels,
          advisory: r.travelAdvisory || null,
        })),
      };
    },
  },

  // -- WEATHER: CURRENT CONDITIONS --
  {
    name: "maps_weather",
    description: "Get current weather conditions for a location using Google Weather API.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        lat: { type: "number", description: "Latitude" },
        lng: { type: "number", description: "Longitude" },
      },
      required: ["lat", "lng"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const url = "https://weather.googleapis.com/v1/currentConditions:lookup?location.latitude=" + params.lat + "&location.longitude=" + params.lng + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.error) return { error: data.error.message || JSON.stringify(data.error) };
      return data;
    },
  },

  // -- WEATHER: FORECAST --
  {
    name: "maps_weather_forecast",
    description: "Get weather forecast (up to 10 days) for a location.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        lat: { type: "number", description: "Latitude" },
        lng: { type: "number", description: "Longitude" },
        days: { type: "number", description: "Forecast days (1-10). Default: 5" },
      },
      required: ["lat", "lng"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const days = Math.min(params.days || 5, 10);
      const url = "https://weather.googleapis.com/v1/forecast/days:lookup?location.latitude=" + params.lat + "&location.longitude=" + params.lng + "&days=" + days + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.error) return { error: data.error.message || JSON.stringify(data.error) };
      return data;
    },
  },

  // -- SOLAR API --
  {
    name: "maps_solar",
    description: "Get solar potential data for a building at given coordinates: panel layout, energy production estimates, roof segments.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        lat: { type: "number", description: "Latitude" },
        lng: { type: "number", description: "Longitude" },
      },
      required: ["lat", "lng"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const url = "https://solar.googleapis.com/v1/buildingInsights:findClosest?location.latitude=" + params.lat + "&location.longitude=" + params.lng + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.error) return { error: data.error.message || JSON.stringify(data.error) };
      const sp = data.solarPotential || {};
      return {
        name: data.name,
        center: data.center,
        imageryDate: data.imageryDate,
        maxArrayPanelsCount: sp.maxArrayPanelsCount,
        maxSunshineHoursPerYear: sp.maxSunshineHoursPerYear,
        carbonOffsetFactorKgPerMwh: sp.carbonOffsetFactorKgPerMwh,
        roofSegments: (sp.roofSegmentStats || []).slice(0, 5).map(s => ({
          pitchDegrees: s.pitchDegrees,
          azimuthDegrees: s.azimuthDegrees,
          areaMeters2: s.stats ? s.stats.areaMeters2 : null,
          sunshineHoursPerYear: s.stats ? s.stats.sunshineQuantiles : null,
        })),
        panels: sp.solarPanelConfigs ? sp.solarPanelConfigs.slice(0, 3).map(c => ({
          panelsCount: c.panelsCount,
          yearlyEnergyDcKwh: c.yearlyEnergyDcKwh,
        })) : [],
      };
    },
  },

  // -- AIR QUALITY --
  {
    name: "maps_air_quality",
    description: "Get current air quality index and pollutant data for a location.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        lat: { type: "number", description: "Latitude" },
        lng: { type: "number", description: "Longitude" },
      },
      required: ["lat", "lng"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const url = "https://airquality.googleapis.com/v1/currentConditions:lookup?key=" + MAPS_API_KEY();
      const body = { location: { latitude: params.lat, longitude: params.lng } };
      const data = await httpPost(url, body);
      if (data.error) return { error: data.error.message || JSON.stringify(data.error) };
      return data;
    },
  },

  // -- POLLEN --
  {
    name: "maps_pollen",
    description: "Get pollen forecast for a location: grass, tree, weed indices.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        lat: { type: "number", description: "Latitude" },
        lng: { type: "number", description: "Longitude" },
        days: { type: "number", description: "Forecast days (1-5). Default: 1" },
      },
      required: ["lat", "lng"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "GOOGLE_MAPS_API_KEY not set" };
      const days = Math.min(params.days || 1, 5);
      const url = "https://pollen.googleapis.com/v1/forecast:lookup?location.latitude=" + params.lat + "&location.longitude=" + params.lng + "&days=" + days + "&key=" + MAPS_API_KEY();
      const data = await httpGet(url);
      if (data.error) return { error: data.error.message || JSON.stringify(data.error) };
      return data;
    },
  },

  // -- SLIDES CREATE --
  {
    name: "slides_create",
    description: "Create a new Google Slides presentation with a title.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Presentation title" },
      },
      required: ["title"],
    },
    handler: async (params, agentId) => {
      try {
        const gc = getAgentAuth(agentId);
        const auth = gc.getDriveClient().context._options.auth;
        if (!auth) return { error: "OAuth client not available — check google_auth setup" };
        const slides = google.slides({ version: "v1", auth: auth });
        const res = await slides.presentations.create({ requestBody: { title: params.title } });
        return { success: true, presentationId: res.data.presentationId, title: res.data.title, url: "https://docs.google.com/presentation/d/" + res.data.presentationId };
      } catch (e) {
        return { error: e.message };
      }
    },
  },

  // -- SLIDES ADD SLIDE --
  {
    name: "slides_add_slide",
    description: "Add a new slide to an existing Google Slides presentation.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        presentation_id: { type: "string", description: "Presentation ID" },
        layout: { type: "string", description: "Layout: BLANK, TITLE, TITLE_AND_BODY, SECTION_HEADER, etc. Default: BLANK" },
      },
      required: ["presentation_id"],
    },
    handler: async (params, agentId) => {
      try {
        const gc = getAgentAuth(agentId);
        const auth = gc.getDriveClient().context._options.auth;
        if (!auth) return { error: "OAuth client not available — check google_auth setup" };
        const slides = google.slides({ version: "v1", auth: auth });
        const pres = await slides.presentations.get({ presentationId: params.presentation_id });
        const layouts = pres.data.layouts || [];
        const layout = params.layout || "BLANK";
        const match = layouts.find(l => l.layoutProperties && l.layoutProperties.name && l.layoutProperties.name.toUpperCase().includes(layout));
        const requests = [{ createSlide: { slideLayoutReference: match ? { layoutId: match.objectId } : { predefinedLayout: layout } } }];
        const res = await slides.presentations.batchUpdate({ presentationId: params.presentation_id, requestBody: { requests: requests } });
        return { success: true, replies: res.data.replies };
      } catch (e) {
        return { error: e.message };
      }
    },
  },

  // -- TASKS COMPLETE --
  {
    name: "tasks_complete",
    description: "Mark a Google Task as completed.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        tasklist_id: { type: "string", description: "Task list ID (use @default for default list)" },
        task_id: { type: "string", description: "Task ID to complete" },
      },
      required: ["tasklist_id", "task_id"],
    },
    handler: async (params, agentId) => {
      try {
        const gc = getAgentAuth(agentId);
        const auth = gc.getDriveClient().context._options.auth;
        if (!auth) return { error: "OAuth client not available — check google_auth setup" };
        const tasks = google.tasks({ version: "v1", auth: auth });
        const res = await tasks.tasks.patch({
          tasklist: params.tasklist_id || "@default",
          task: params.task_id,
          requestBody: { status: "completed" },
        });
        return { id: res.data.id, title: res.data.title, status: res.data.status, completed: res.data.completed };
      } catch (e) {
        return { error: e.message };
      }
    },
  },

  // -- TASKS UPDATE --
  {
    name: "tasks_update",
    description: "Update a Google Task title, notes, or due date.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        tasklist_id: { type: "string", description: "Task list ID" },
        task_id: { type: "string", description: "Task ID" },
        title: { type: "string", description: "New title" },
        notes: { type: "string", description: "New notes/description" },
        due: { type: "string", description: "Due date in RFC 3339 format" },
      },
      required: ["tasklist_id", "task_id"],
    },
    handler: async (params, agentId) => {
      try {
        const gc = getAgentAuth(agentId);
        const auth = gc.getDriveClient().context._options.auth;
        if (!auth) return { error: "OAuth client not available — check google_auth setup" };
        const tasks = google.tasks({ version: "v1", auth: auth });
        const body = {};
        if (params.title) body.title = params.title;
        if (params.notes) body.notes = params.notes;
        if (params.due) body.due = params.due;
        const res = await tasks.tasks.patch({ tasklist: params.tasklist_id || "@default", task: params.task_id, requestBody: body });
        return { id: res.data.id, title: res.data.title, status: res.data.status };
      } catch (e) {
        return { error: e.message };
      }
    },
  },

  // -- TASKS DELETE --
  {
    name: "tasks_delete",
    description: "Delete a Google Task.",
    permission: "confirm",
    input_schema: {
      type: "object",
      properties: {
        tasklist_id: { type: "string", description: "Task list ID" },
        task_id: { type: "string", description: "Task ID to delete" },
      },
      required: ["tasklist_id", "task_id"],
    },
    handler: async (params, agentId) => {
      try {
        const gc = getAgentAuth(agentId);
        const auth = gc.getDriveClient().context._options.auth;
        if (!auth) return { error: "OAuth client not available — check google_auth setup" };
        const tasks = google.tasks({ version: "v1", auth: auth });
        await tasks.tasks.delete({ tasklist: params.tasklist_id || "@default", task: params.task_id });
        return { success: true, deleted: true, task_id: params.task_id };
      } catch (e) {
        return { error: e.message };
      }
    },
  },

  // -- CONTACTS CREATE --
  {
    name: "contacts_create",
    description: "Create a new Google Contact with name, email, phone, and notes.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        first_name: { type: "string", description: "First name" },
        last_name: { type: "string", description: "Last name" },
        email: { type: "string", description: "Email address" },
        phone: { type: "string", description: "Phone number" },
        notes: { type: "string", description: "Notes about the contact" },
      },
      required: ["first_name"],
    },
    handler: async (params, agentId) => {
      try {
        const gc = getAgentAuth(agentId);
        const auth = gc.getDriveClient().context._options.auth;
        if (!auth) return { error: "OAuth client not available — check google_auth setup" };
        const people = google.people({ version: "v1", auth: auth });
        const person = { names: [{ givenName: params.first_name, familyName: params.last_name || "" }] };
        if (params.email) person.emailAddresses = [{ value: params.email }];
        if (params.phone) person.phoneNumbers = [{ value: params.phone }];
        if (params.notes) person.biographies = [{ value: params.notes }];
        const res = await people.people.createContact({ requestBody: person });
        return { success: true, resourceName: res.data.resourceName, name: (res.data.names || [])[0] };
      } catch (e) {
        return { error: e.message };
      }
    },
  },

  // -- CLOUD STORAGE: LIST BUCKETS --
  {
    name: "gcs_list_buckets",
    description: "List Google Cloud Storage buckets for the project.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        project_id: { type: "string", description: "GCP project ID" },
      },
      required: ["project_id"],
    },
    handler: async (params, agentId) => {
      try {
        const gc = getAgentAuth(agentId);
        const auth = gc.getDriveClient().context._options.auth;
        if (!auth) return { error: "OAuth client not available — check google_auth setup" };
        const storage = google.storage({ version: "v1", auth: auth });
        const res = await storage.buckets.list({ project: params.project_id });
        return { success: true, buckets: (res.data.items || []).map(b => ({ name: b.name, location: b.location, storageClass: b.storageClass, created: b.timeCreated })) };
      } catch (e) {
        return { error: e.message };
      }
    },
  },

  // -- CLOUD STORAGE: LIST OBJECTS --
  {
    name: "gcs_list_objects",
    description: "List objects in a Google Cloud Storage bucket.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        bucket: { type: "string", description: "Bucket name" },
        prefix: { type: "string", description: "Object prefix filter" },
        max_results: { type: "number", description: "Max objects to return. Default: 20" },
      },
      required: ["bucket"],
    },
    handler: async (params, agentId) => {
      try {
        const gc = getAgentAuth(agentId);
        const auth = gc.getDriveClient().context._options.auth;
        if (!auth) return { error: "OAuth client not available — check google_auth setup" };
        const storage = google.storage({ version: "v1", auth: auth });
        const opts = { bucket: params.bucket, maxResults: params.max_results || 20 };
        if (params.prefix) opts.prefix = params.prefix;
        const res = await storage.objects.list(opts);
        return { objects: (res.data.items || []).map(o => ({ name: o.name, size: o.size, contentType: o.contentType, updated: o.updated })) };
      } catch (e) {
        return { error: e.message };
      }
    },
  },

  // -- PAGESPEED INSIGHTS --
  {
    name: "pagespeed_analyze",
    description: "Analyze a web page performance using Google PageSpeed Insights API.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL to analyze" },
        strategy: { type: "string", description: "mobile or desktop. Default: mobile" },
      },
      required: ["url"],
    },
    handler: async (params) => {
      if (!MAPS_API_KEY()) return { error: "API key not set" };
      const strategy = params.strategy || "mobile";
      const apiUrl = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=" + encodeURIComponent(params.url) + "&strategy=" + strategy + "&key=" + MAPS_API_KEY();
      const data = await httpGet(apiUrl);
      if (data.error) return { error: data.error.message };
      const lh = data.lighthouseResult || {};
      const cats = lh.categories || {};
      return {
        url: data.id,
        scores: {
          performance: cats.performance ? Math.round(cats.performance.score * 100) : null,
          accessibility: cats.accessibility ? Math.round(cats.accessibility.score * 100) : null,
          best_practices: cats["best-practices"] ? Math.round(cats["best-practices"].score * 100) : null,
          seo: cats.seo ? Math.round(cats.seo.score * 100) : null,
        },
        metrics: {
          first_contentful_paint: lh.audits && lh.audits["first-contentful-paint"] ? lh.audits["first-contentful-paint"].displayValue : null,
          largest_contentful_paint: lh.audits && lh.audits["largest-contentful-paint"] ? lh.audits["largest-contentful-paint"].displayValue : null,
          total_blocking_time: lh.audits && lh.audits["total-blocking-time"] ? lh.audits["total-blocking-time"].displayValue : null,
          cumulative_layout_shift: lh.audits && lh.audits["cumulative-layout-shift"] ? lh.audits["cumulative-layout-shift"].displayValue : null,
          speed_index: lh.audits && lh.audits["speed-index"] ? lh.audits["speed-index"].displayValue : null,
        },
      };
    },
  },
];

module.exports = { EXTENDED_TOOL_DEFS };

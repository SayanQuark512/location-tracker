const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;
const DATA_FILE = path.join(__dirname, 'visits.json');

app.use(express.json());
app.use(express.static('public'));

// ---------- CORS: allow requests from your GitHub Pages site (or any origin) ----------
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*'); // চাইলে '*' এর বদলে তোমার নির্দিষ্ট GitHub Pages URL দিতে পারো, যেমন 'https://yourusername.github.io'
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ---------- Helper: load/save visit data (simple JSON file, no DB needed) ----------
function loadVisits() {
  if (!fs.existsSync(DATA_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
  } catch {
    return [];
  }
}

function saveVisits(visits) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(visits, null, 2));
}

// ---------- Helper: get real visitor IP (handles proxies) ----------
function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  let ip = forwarded ? forwarded.split(',')[0].trim() : req.socket.remoteAddress;
  // clean IPv6-mapped IPv4 addresses like ::ffff:1.2.3.4
  if (ip && ip.startsWith('::ffff:')) ip = ip.substring(7);
  return ip;
}

// ---------- Helper: reverse-geocode GPS lat/lon into city/state (free, no API key) ----------
async function reverseGeocode(lat, lon) {
  const response = await fetch(
    `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`,
    { headers: { 'User-Agent': 'location-tracker-app' } } // Nominatim requires a User-Agent
  );
  const data = await response.json();
  const addr = data.address || {};
  return {
    country: addr.country || 'Unknown',
    state: addr.state || 'Unknown',
    city: addr.city || addr.town || addr.village || addr.suburb || 'Unknown',
  };
}

// ---------- Route: call this whenever a visitor loads a page / views a product ----------
// Example: fetch('/track', { method: 'POST', body: JSON.stringify({ product: 'Product A', lat, lon }) })
app.post('/track', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const { product, lat, lon } = req.body || {};

    let locationInfo;
    let source;

    if (lat && lon) {
      // GPS coordinates were sent by the browser (user allowed permission) — most accurate
      try {
        locationInfo = await reverseGeocode(lat, lon);
        locationInfo.connectionType = 'N/A (GPS is accurate regardless)';
        source = 'GPS';
      } catch {
        locationInfo = { country: 'Unknown', state: 'Unknown', city: 'Unknown', connectionType: 'N/A' };
        source = 'GPS (lookup failed)';
      }
    } else if (ip && ip !== '127.0.0.1' && ip !== '::1') {
      // Fallback: approximate location from IP address
      // fields= parameter also asks for "mobile" flag: true = mobile carrier data, false = broadband/WiFi ISP
      const response = await fetch(`http://ip-api.com/json/${ip}?fields=status,country,regionName,city,isp,mobile`);
      const ipData = await response.json();
      locationInfo = {
        country: ipData.country || 'Unknown',
        state: ipData.regionName || 'Unknown',
        city: ipData.city || 'Unknown',
        isp: ipData.isp || 'Unknown',
        connectionType: ipData.mobile ? 'Mobile Data' : 'WiFi/Broadband',
      };
      source = 'IP (approx)';
    } else {
      locationInfo = { country: 'Unknown', state: 'Unknown', city: 'Unknown', isp: 'Unknown', connectionType: 'Unknown' };
      source = 'Unknown';
    }

    const visits = loadVisits();
    visits.push({
      ip,
      country: locationInfo.country,
      state: locationInfo.state,
      city: locationInfo.city,
      lat: lat || null,
      lon: lon || null,
      source,              // 'GPS' হলে খুব নির্ভুল, 'IP (approx)' হলে আনুমানিক
      connectionType: locationInfo.connectionType || 'N/A',  // 'Mobile Data' বা 'WiFi/Broadband' — reliability বোঝার জন্য
      isp: locationInfo.isp || null,
      product: product || null,
      timestamp: new Date().toISOString(),
    });
    saveVisits(visits);

    res.json({ success: true });
  } catch (err) {
    console.error('Tracking error:', err);
    res.status(500).json({ success: false });
  }
});

// ---------- Route: dashboard data - aggregated counts by location ----------
app.get('/api/stats', (req, res) => {
  const visits = loadVisits();

  const byState = {};
  const byCity = {};
  const byProduct = {};

  visits.forEach(v => {
    byState[v.state] = (byState[v.state] || 0) + 1;
    byCity[v.city] = (byCity[v.city] || 0) + 1;
    if (v.product) byProduct[v.product] = (byProduct[v.product] || 0) + 1;
  });

  res.json({
    totalVisits: visits.length,
    byState,
    byCity,
    byProduct,
    recent: visits.slice(-20).reverse(),
  });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Dashboard: http://localhost:${PORT}/dashboard.html`);
});

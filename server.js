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

// ---------- Route: call this whenever a visitor loads a page / views a product ----------
// Example: fetch('/track', { method: 'POST', body: JSON.stringify({ product: 'Product A' }) })
app.post('/track', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const { product } = req.body || {};

    // Skip geolocation for local testing (localhost has no location)
    let locationData = { status: 'success', country: 'Unknown', regionName: 'Unknown', city: 'Unknown' };

    if (ip && ip !== '127.0.0.1' && ip !== '::1') {
      const response = await fetch(`http://ip-api.com/json/${ip}`);
      locationData = await response.json();
    }

    const visits = loadVisits();
    visits.push({
      ip,
      country: locationData.country || 'Unknown',
      state: locationData.regionName || 'Unknown',
      city: locationData.city || 'Unknown',
      lat: locationData.lat || null,   // এলাকা-ভিত্তিক অতিরিক্ত precision (ম্যাপে প্লট করতে কাজে লাগবে)
      lon: locationData.lon || null,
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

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
  res.header('Access-Control-Allow-Origin', '*');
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
  if (ip && ip.startsWith('::ffff:')) ip = ip.substring(7);
  return ip;
}

// ---------- Helper: send Telegram notification (fire-and-forget, won't block tracking) ----------
async function sendTelegramNotification(visit) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) return;

  const message =
    `🔔 নতুন ভিজিট!\n` +
    `📍 ${visit.city}, ${visit.state}\n` +
    `${visit.source === 'GPS' ? '🎯' : '📡'} Source: ${visit.source}\n` +
    `📶 Connection: ${visit.connectionType}\n` +
    `🛍️ Product: ${visit.product || 'N/A'}\n` +
    `🌐 IP: ${visit.ip}`;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message }),
    });
  } catch (err) {
    console.error('Telegram notification failed:', err);
  }
}

// ---------- Helper: reverse-geocode GPS lat/lon into city/state (free, no API key) ----------
async function reverseGeocode(lat, lon) {
  const response = await fetch(
    `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`,
    { headers: { 'User-Agent': 'location-tracker-app' } }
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
app.post('/track', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const { product, lat, lon } = req.body || {};

    let locationInfo;
    let source;

    if (lat && lon) {
      try {
        locationInfo = await reverseGeocode(lat, lon);
        locationInfo.connectionType = 'N/A (GPS is accurate regardless)';
        source = 'GPS';
      } catch {
        locationInfo = { country: 'Unknown', state: 'Unknown', city: 'Unknown', connectionType: 'N/A' };
        source = 'GPS (lookup failed)';
      }
    } else if (ip && ip !== '127.0.0.1' && ip !== '::1') {
      const response = await fetch(`http://ip-api.com/json/${ip}?fields=status,country,regionName,city,lat,lon,isp,mobile`);
      const ipData = await response.json();
      locationInfo = {
        country: ipData.country || 'Unknown',
        state: ipData.regionName || 'Unknown',
        city: ipData.city || 'Unknown',
        lat: ipData.lat || null,
        lon: ipData.lon || null,
        isp: ipData.isp || 'Unknown',
        connectionType: ipData.mobile ? 'Mobile Data' : 'WiFi/Broadband',
      };
      source = 'IP (approx)';
    } else {
      locationInfo = { country: 'Unknown', state: 'Unknown', city: 'Unknown', isp: 'Unknown', connectionType: 'Unknown' };
      source = 'Unknown';
    }

    const visits = loadVisits();
    const newVisit = {
      ip,
      country: locationInfo.country,
      state: locationInfo.state,
      city: locationInfo.city,
      lat: lat || locationInfo.lat || null,
      lon: lon || locationInfo.lon || null,
      source,
      connectionType: locationInfo.connectionType || 'N/A',
      isp: locationInfo.isp || null,
      product: product || null,
      timestamp: new Date().toISOString(),
    };
    visits.push(newVisit);
    saveVisits(visits);

    sendTelegramNotification(newVisit);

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

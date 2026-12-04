// Olympia Builders website: contact form spam filter (Cloudflare Pages Function at /api/contact).
//
// The contact form posts here first. Junk is answered with a normal "thank you" and goes no
// further; everything else is passed on to the Google script that emails the office.
// The same checks also run inside that Google script (see SCRIPT_URL), so robots that post
// to it directly are caught there too. Keep the two copies of isSpam_ the same.

const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwXSS49COfclQIcYwl2P3IApB6CuyUAPaodvZYBue-I33DPty9Q-Uk9zVDCqB8zmXEX/exec';

// Link addresses only junk uses.
const SPAM_HOSTS = /\b(telegra\.ph|t\.me|telegram\.(me|org)|bit\.ly|tinyurl\.com|cutt\.ly|rb\.gy|is\.gd|goo\.su|clck\.ru|tg\.pagesite|wa\.me|linktr\.ee|blogspot\.|sites\.google\.com|forms\.gle|docs\.google\.com\/forms)\b/i;

// Words and phrases that real home-building inquiries do not use. Each one found is 1 point.
const SPAM_WORDS = {
  'money offer': /\b(earn|earning|income|profit|per (month|day|week)|passive)\b/i,
  'crypto': /\b(crypto\w*|bitcoin|btc|usdt|ethereum|binance|forex|trading signals?)\b/i,
  'adult or gambling': /\b(casino|betting|gambling|porn\w*|xxx|sexy?|dating|viagra|cialis|pharmacy)\b/i,
  'website or SEO sales': /\b(seo|backlinks?|search engine|google ranking|rank (your|on)|traffic to your|web ?design services|guest post)\b/i,
  'marketing sales': /\b(marketing (agency|services)|lead generation|more leads|virtual assistants?|outsourc\w*)\b/i,
  'loan offer': /\b(loans?|funding approved|business funding|merchant cash|credit repair)\b/i,
  'junk phrase': /\b(read the (latest )?news|click (here|the link|below)|limited time|act now|congratulations|you have won|claim your)\b/i
};

// Returns the reason an inquiry is junk, or '' when it looks real.
function isSpam_(p, q) {
  // 1. A hidden field that people never see or fill in. Automated junk usually fills it.
  if (text_(p._wpcf7_ak_hp_textarea, 50) !== '') return 'filled the hidden field';

  // 2. The contact page stamps the time it was opened, and counts how long the visitor
  //    spent on it. Robots that post straight to this address have no real stamp, and
  //    robots that fill the form in under 3 seconds are too fast for a person.
  const opened = Number(text_(p._wpcf7_ak_js, 20));
  if (!opened || opened < 1600000000000) return 'did not come from the contact page';
  if (Math.abs(Date.now() - opened) > 4 * 24 * 3600 * 1000) return 'old copy of the contact page';
  const spent = Number(text_(p._t, 20));
  if (p._t != null && p._t !== '' && spent >= 0 && spent < 3000) return 'filled in faster than a person can';

  const all = [q.name, q.email, q.phone, q.start, q.project].join('\n');

  // 3. Links to places only junk uses.
  if (SPAM_HOSTS.test(all)) return 'link to a spam site';

  // 4. Writing in Russian, Belarusian, Ukrainian, Arabic, Chinese and similar scripts.
  if (/[\u0400-\u052F\u2DE0-\u2DFF\uA640-\uA69F؀-ۿ฀-๿぀-ヿ一-鿿가-힯]/.test(all)) return 'foreign script';

  // 5. The "send me your email so I can send photos" scam: the photos turn out to be harmful links.
  if (/\b(can'?t|cannot|can not|unable to|won'?t let me|doesn'?t let me) (send|attach|upload|share)\b[^.?!]{0,40}\b(through|thru|on|via|in|with) (this|the|your) (form|website|site|page)/i.test(q.project)) return 'asks for an email to send photos (known scam)';
  const asksEmail = /\b(do you have an?|what('?s| is) (your|the)|send me (your|an?)|provide (your|an?)|give me (your|an?))\s*(e-?mail|email address)\b|\bemail address\?/i.test(q.project);
  const photos = /\b(photos?|pictures?|pics|images?|files?|documents?|plans?|video)\b/i.test(q.project);
  const listing = /\b(listing (my|our|the) (house|home|property)|selling (my|our) (house|home)|my realtor|realtor (suggested|recommended|said)|home inspector (said|suggested))\b/i.test(q.project);
  if (asksEmail && (photos || listing) && (!q.phone || listing)) return 'asks for an email to send photos (known scam)';

  // 6. Points for other signs; 2 or more points is junk.
  let points = 0;
  const reasons = [];
  const links = (all.match(/(https?:\/\/|www\.)\S+/gi) || []).length;
  if (links >= 2) { points += links >= 3 ? 2 : 1; reasons.push(links + ' links'); }
  if (/https?:\/\/|www\./i.test(q.name + ' ' + q.start + ' ' + q.phone)) { points += 2; reasons.push('link in a short box'); }
  Object.keys(SPAM_WORDS).forEach(function(k) { if (SPAM_WORDS[k].test(all)) { points += 1; reasons.push(k); } });
  const digits = q.phone.replace(/\D/g, '');
  if (q.phone && (digits.length < 10 || (digits.length === 11 && digits[0] !== '1') || digits.length > 11)) { points += 1; reasons.push('not a US phone number'); }
  const letters = q.project.replace(/[^A-Za-z]/g, '');
  if (letters.length > 20 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.7) { points += 1; reasons.push('all capitals'); }
  if (asksEmail) { points += 1; reasons.push('asks for our email'); }
  if (listing) { points += 1; reasons.push('selling-my-house story'); }
  if (points >= 2) return reasons.join(', ');

  return '';
}

function text_(v, max) {
  return String(v == null ? '' : v).replace(/\u0000/g, '').trim().slice(0, max);
}


function json_(ok, note) {
  return new Response(JSON.stringify({ ok: ok, note: note || '' }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

export async function onRequestPost({ request }) {
  let form;
  try {
    form = await request.formData();
  } catch (err) {
    return json_(false, 'missing');
  }
  const p = {};
  for (const [k, v] of form.entries()) if (typeof v === 'string' && !(k in p)) p[k] = v;

  const q = {
    name: text_(p.name, 200),
    email: text_(p.email, 200),
    phone: text_(p['your-phone'], 60),
    start: text_(p['your-timeline'], 200),
    project: text_(p['your-project'], 5000)
  };
  if (!q.name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q.email) || !q.project) return json_(false, 'missing');

  const why = isSpam_(p, q);
  if (why) {
    console.log('Blocked (' + why + '): ' + q.name + ' <' + q.email + '>');
    return json_(true); // looks accepted, so the robot moves on
  }

  try {
    const res = await fetch(SCRIPT_URL, { method: 'POST', body: new URLSearchParams(p), redirect: 'follow' });
    const out = await res.json();
    return json_(!!(out && out.ok), out && out.note);
  } catch (err) {
    console.error(err);
    return json_(false, 'error');
  }
}

export function onRequestGet() {
  return json_(true, 'ready');
}

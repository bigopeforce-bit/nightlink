// Seed content for NIGHTLINK.
// Uses generative artwork (no photographs of real people) and clearly-marked sample listings.

import { artSvg } from './art.js';

const PROFILES = [
  ['Amara', 27, 'Lekki', 'Admiralty Way', 'One Night Stand', 'Available Tonight', 1,
    'Slow evenings, good conversation, no rush.',
    'I am warm, observant and a little old-fashioned about manners. I enjoy jazz bars, late dinners and company that knows how to listen. My listing is managed for me — requests go to the concierge.',
    'Jazz, Rooftop dinners, Old films', 'Dinner first, discreet venues only.'],
  ['Zara', 24, 'Victoria Island', 'Oniru', 'Short Time', 'Available Today', 1,
    'Sunlight, good music, easy company.',
    'Art student with a soft spot for quiet mornings and loud playlists. I like honest people with a sense of humour. Everything goes through the concierge, so please be respectful and patient.',
    'Art galleries, Afrobeats, Coffee', 'Daytime only, central locations.'],
  ['Ifeoma', 29, 'Ikoyi', 'Banana Island', 'Overnight', 'Available This Weekend', 0,
    'Dinner, then nowhere to be.',
    'I work hard all week, so weekends are for slowing down. I appreciate thoughtful company, good wine and conversation that goes past midnight.',
    'Wine, Travel, Modern art', 'Weekends only. Planned in advance.'],
  ['Tolu', 26, 'Yaba', 'Akoka', 'Casual Dating', 'Available Today', 0,
    'Something easy and uncomplicated.',
    'Designer, night owl, terrible at chess but always willing to play. Looking for someone kind, curious and relaxed about where this goes.',
    'Design, Street food, Vinyl', 'No pressure, no expectations.'],
  ['Chidinma', 31, 'Abuja', 'Maitama', 'Serious Relationship', 'Available This Weekend', 1,
    'Looking for something with a future.',
    'Consultant, early riser, collector of houseplants. I am not here for games — I would rather meet one person properly than five casually.',
    'Sailing, Cooking, Bookshops', 'Meeting in public first, always.'],
  ['Bisi', 25, 'Surulere', 'Ojuelegba', 'Friendship', 'Available Tonight', 0,
    'Good company, good food, no expectations.',
    'Chef by training, talker by nature. I make an excellent jollof and an even better argument about music. Friendship first, everything else later.',
    'Cooking, Karaoke, Football', 'Friendly meetups, public venues.'],
  ['Nneka', 28, 'Port Harcourt', 'GRA Phase 2', 'Overnight', 'Temporarily Unavailable', 0,
    'Away for a while — back soon.',
    'Music teacher and part-time night owl. Currently travelling; my listing stays up so you can save it, but requests are paused until I return.',
    'Piano, Stargazing, Rum cocktails', 'Unavailable until further notice.'],
  ['Sade', 30, 'Ikeja', 'GRA', 'Short Time', 'Available Tonight', 0,
    'Late night, easy conversation.',
    'Architect, insomniac, collector of beautiful lamps. I like people who are punctual, courteous and know what they want.',
    'Architecture, Cocktail bars, Vinyl', 'Evenings after 9pm.'],
  ['Yemi', 33, 'Lagos', 'Ikeja', 'Casual Dating', 'Available This Weekend', 0,
    'Curious, discreet, low drama.',
    'I travel a lot for work and enjoy meeting people who are at ease with themselves. Clear communication matters more to me than anything else.',
    'Coffee, Photography, Swimming', 'Public first meetings only.']
];

const svgToBase64 = (svg) => {
  if (typeof Buffer !== 'undefined') return Buffer.from(svg, 'utf8').toString('base64');
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

export function seedContent(db, crypto, now = new Date().toISOString()) {
  const count = db.get('SELECT COUNT(*) AS c FROM profiles')?.c || 0;
  if (count > 0) return 0;

  let created = 0;
  PROFILES.forEach((p, i) => {
    const [name, age, location, area, category, availability, featured, headline, bio, interests, preferences] = p;
    const mediaId = `seed-${i + 1}`;
    const svg = artSvg(i);
    db.run('INSERT OR REPLACE INTO media(id, mime, bytes, data, alt, created_by, created_at) VALUES(?,?,?,?,?,?,?)',
      [mediaId, 'image/svg+xml', svg.length, svgToBase64(svg), `Abstract artwork for ${name}`, null, now]);
    const id = crypto.randomId();
    const until = availability === 'Available Tonight' ? new Date(Date.now() + 864e5).toISOString() : new Date(Date.now() + 3 * 864e5).toISOString();
    db.run(`INSERT INTO profiles(id, slug, name, age, category, location, area, headline, bio, interests, preferences, availability, available_until, status, media_id, is_featured, views, consent_confirmed, consent_note, consent_at, created_at, updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, age, category, location, area, headline, bio, interests, preferences,
        availability, availability.startsWith('Available') ? until : null, 'published', mediaId, featured, 40 + i * 17,
        1, 'Sample listing. Consent recorded with the person represented before publication.', now, now, now]);
    created++;
  });
  return created;
}

// Shared by the XML importer and browser display helpers. Keep the parser
// and Node hashing dependencies out of the stock and sales pages.
import { phoneKey } from './stock-customer-match.mjs';

// A tag with attributes comes back as { '#text': …, '@TYPE': … }.
export const text = (value) => {
  if (value == null) return '';
  if (typeof value === 'object' && !Array.isArray(value)) return text(value['#text']);
  if (Array.isArray(value)) return text(value[0]);
  return String(value);
};
export const trimmed = (value) => text(value).trim();

// Words that make the part after the spaces the rest of a firm's name, not a
// place ("VAIBHAV  LAXMI INTERPRISE"). Kept in step with tally_party_parts()
// in db/migrations/0036_tally_party_surnames.sql.
export const FIRM_WORDS = /\b(enterprises?|enterprizes?|interprises?|interprizes?|associates?|controls?|traders?|trading|builders?|constructions?|industries|pvt|ltd|limited|llp|co|company|corporation|agency|agencies|solutions?|developers?|infra\w*|projects?|services|sons|brothers|bros|group|works|hardware|sanitary|sanitation|electricals?|interiors?|architects?|consultants?|engineers?|engineering|contractors?|suppliers?|decor\w*)\b/i;
// Surnames written after the spaces, before the place (or alone):
// "RAKESH  VERMA", "MAMTA  VERMA CHINHAT", "ANIL  SINGH YADAV ALIGANJ".
// ponytail: a fixed list of common local surnames. Left as the place when a
// place word follows ("THAKUR GANJ", "SHUKLA CHAURAHA").
const SURNAMES = 'verma|sharma|gupta|singh|yadav|kumar|mishra|shukla|srivastava|tiwari|tripathi|pandey|agarwal|agrawal|jain|khan|saxena|dubey|dwivedi|chauhan|rajput|bajpai|awasthi|dixit|kapoor|arora|tandon|sinha|maurya|rawat|rastogi|mehrotra|bhatia|siddiqui|ansari|ahmad|ahmed|rizvi|kushwaha|nigam|khanna|malhotra|chaudhary|chaudhari|rathore|thakur|soni|prajapati|katiyar|sachan';
export const SURNAME_FIRST = new RegExp(`^((?:${SURNAMES})(?: (?:${SURNAMES}))*)(?: (.*))?$`, 'i');
const PLACE_WORD = /^(ganj|chauraha|nagar|puram|colony|market|marg|road|vihar|bagh|mod|tola)\b/i;

/** "MEERA JOSHI        GREEN PARK" → { name, locality }: split at the first run of 2+ spaces. */
export function splitPartyName(value) {
  const s = text(value).trim();
  const m = s.match(/^(.*?\S)\s{2,}(\S.*)$/);
  if (!m) return { name: s, locality: '' };
  const [, name, rest] = m;
  if (FIRM_WORDS.test(rest)) return { name: `${name} ${rest.replace(/\s+/g, ' ')}`, locality: '' };
  const tidy = rest.replace(/\s+/g, ' ');
  const sur = tidy.match(SURNAME_FIRST);
  if (sur && !PLACE_WORD.test(sur[2] || '')) return { name: `${name} ${sur[1]}`, locality: sur[2] || '' };
  return { name, locality: rest };
}

/** "VIKAS RANA (9811122233 )" → { name: 'VIKAS RANA', phone: '9811122233' }. */
export function parseSalesman(value) {
  const s = trimmed(value);
  if (!s) return { name: '', phone: '' };
  const m = s.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  const name = (m ? m[1] : s).trim();
  const phone = m ? phoneKey(m[2]) : '';
  return { name, phone: /^[6-9]\d{9}$/.test(phone) ? phone : '' };
}

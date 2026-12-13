-- The area after a Tally party's name is not always a place (0028 took
-- everything after the first 2+ spaces):
--   "VAIBHAV  LAXMI INTERPRISE"    the rest of a firm's name: no area
--   "ROHAN  VERMA SAROJINI NAGAR"  a surname, then the place: area "Sarojini Nagar"
-- Same rules as splitPartyName() in lib/tally-parse.mjs; keep the word lists in step.
-- customer_key is left as it was: it must keep matching app customers.
CREATE OR REPLACE FUNCTION tally_party_parts(ledger TEXT) RETURNS TEXT[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  WITH s AS (
    SELECT TRIM(REGEXP_REPLACE(SPLIT_PART(x, CHR(1), 1), '\s+', ' ', 'g')) AS name,
           TRIM(REGEXP_REPLACE(SPLIT_PART(x, CHR(1), 2), '\s+', ' ', 'g')) AS rest
      FROM (SELECT REGEXP_REPLACE(TRIM(COALESCE(ledger, '')), '\s{2,}', CHR(1)) AS x) r
  ), p AS (
    SELECT CASE
             WHEN rest ~* '\m(enterprises?|enterprizes?|interprises?|interprizes?|associates?|controls?|traders?|trading|builders?|constructions?|industries|pvt|ltd|limited|llp|co|company|corporation|agency|agencies|solutions?|developers?|infra\w*|projects?|services|sons|brothers|bros|group|works|hardware|sanitary|sanitation|electricals?|interiors?|architects?|consultants?|engineers?|engineering|contractors?|suppliers?|decor\w*)\M'
               THEN ARRAY[TRIM(name || ' ' || rest), '']
             WHEN rest ~* '^(verma|sharma|gupta|singh|yadav|kumar|mishra|shukla|srivastava|tiwari|tripathi|pandey|agarwal|agrawal|jain|khan|saxena|dubey|dwivedi|chauhan|rajput|bajpai|awasthi|dixit|kapoor|arora|tandon|sinha|maurya|rawat|rastogi|mehrotra|bhatia|siddiqui|ansari|ahmad|ahmed|rizvi|kushwaha|nigam|khanna|malhotra|chaudhary|chaudhari|rathore|thakur|soni|prajapati|katiyar|sachan) \S+ \S'
               THEN ARRAY[name || ' ' || SPLIT_PART(rest, ' ', 1), SUBSTR(rest, STRPOS(rest, ' ') + 1)]
             ELSE ARRAY[name, rest]
           END AS a
      FROM s
  )
  SELECT ARRAY[NULLIF(INITCAP(a[1]), ''), NULLIF(INITCAP(a[2]), '')] FROM p
$$;

ALTER TABLE tally_vouchers
  ALTER COLUMN party_name SET EXPRESSION AS ((tally_party_parts(party_ledger))[1]),
  ALTER COLUMN party_area SET EXPRESSION AS ((tally_party_parts(party_ledger))[2]);

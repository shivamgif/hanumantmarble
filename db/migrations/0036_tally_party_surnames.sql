-- 0035 moved a surname to the name only when 2+ words of place followed. Prod
-- shows most are "FIRST  SURNAME", "FIRST  SURNAME PLACE" or two surnames
-- ("SINGH YADAV"): move every leading surname, unless a place word follows
-- ("THAKUR GANJ", "SHUKLA CHAURAHA"). Same rules as splitPartyName() in
-- lib/tally-parse.mjs; keep the word lists in step.
CREATE OR REPLACE FUNCTION tally_party_parts(ledger TEXT) RETURNS TEXT[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  WITH s AS (
    SELECT TRIM(REGEXP_REPLACE(SPLIT_PART(x, CHR(1), 1), '\s+', ' ', 'g')) AS name,
           TRIM(REGEXP_REPLACE(SPLIT_PART(x, CHR(1), 2), '\s+', ' ', 'g')) AS rest
      FROM (SELECT REGEXP_REPLACE(TRIM(COALESCE(ledger, '')), '\s{2,}', CHR(1)) AS x) r
  ), m AS (
    SELECT name, rest,
           REGEXP_MATCH(rest, '^((?:verma|sharma|gupta|singh|yadav|kumar|mishra|shukla|srivastava|tiwari|tripathi|pandey|agarwal|agrawal|jain|khan|saxena|dubey|dwivedi|chauhan|rajput|bajpai|awasthi|dixit|kapoor|arora|tandon|sinha|maurya|rawat|rastogi|mehrotra|bhatia|siddiqui|ansari|ahmad|ahmed|rizvi|kushwaha|nigam|khanna|malhotra|chaudhary|chaudhari|rathore|thakur|soni|prajapati|katiyar|sachan)(?: (?:verma|sharma|gupta|singh|yadav|kumar|mishra|shukla|srivastava|tiwari|tripathi|pandey|agarwal|agrawal|jain|khan|saxena|dubey|dwivedi|chauhan|rajput|bajpai|awasthi|dixit|kapoor|arora|tandon|sinha|maurya|rawat|rastogi|mehrotra|bhatia|siddiqui|ansari|ahmad|ahmed|rizvi|kushwaha|nigam|khanna|malhotra|chaudhary|chaudhari|rathore|thakur|soni|prajapati|katiyar|sachan))*)(?: (.*))?$', 'i') AS sur
      FROM s
  ), p AS (
    SELECT CASE
             WHEN rest ~* '\m(enterprises?|enterprizes?|interprises?|interprizes?|associates?|controls?|traders?|trading|builders?|constructions?|industries|pvt|ltd|limited|llp|co|company|corporation|agency|agencies|solutions?|developers?|infra\w*|projects?|services|sons|brothers|bros|group|works|hardware|sanitary|sanitation|electricals?|interiors?|architects?|consultants?|engineers?|engineering|contractors?|suppliers?|decor\w*)\M'
               THEN ARRAY[TRIM(name || ' ' || rest), '']
             WHEN sur IS NOT NULL AND COALESCE(sur[2], '') !~* '^(ganj|chauraha|nagar|puram|colony|market|marg|road|vihar|bagh|mod|tola)\M'
               THEN ARRAY[name || ' ' || sur[1], COALESCE(sur[2], '')]
             ELSE ARRAY[name, rest]
           END AS a
      FROM m
  )
  SELECT ARRAY[NULLIF(INITCAP(a[1]), ''), NULLIF(INITCAP(a[2]), '')] FROM p
$$;

-- Setting the expression again recomputes the stored columns.
ALTER TABLE tally_vouchers
  ALTER COLUMN party_name SET EXPRESSION AS ((tally_party_parts(party_ledger))[1]),
  ALTER COLUMN party_area SET EXPRESSION AS ((tally_party_parts(party_ledger))[2]);

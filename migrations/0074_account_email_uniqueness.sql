-- Reviewed, separately applied schema change. Never run at app startup.
-- No historical email, identity, role or commercial relationship is rewritten.
BEGIN;
LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.users WHERE email IS NOT NULL
    AND lower(btrim(email, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') COLLATE "C") !~ '^[ -~]*$'
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_EMAIL_UNSUPPORTED_REQUIRE_REVIEW: installation refused; no accounts were changed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.users WHERE email IS NOT NULL
    GROUP BY lower(btrim(email, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') COLLATE "C")
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_EMAIL_COLLISIONS_REQUIRE_REVIEW: installation refused; no accounts were changed';
  END IF;
END $$;
ALTER TABLE public.users ADD CONSTRAINT users_account_email_supported
  CHECK (email IS NULL OR lower(btrim(email, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') COLLATE "C") ~ '^[ -~]*$');
CREATE UNIQUE INDEX users_account_email_normalized_unique ON public.users
  (lower(btrim(email, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') COLLATE "C"))
  WHERE email IS NOT NULL;
COMMIT;

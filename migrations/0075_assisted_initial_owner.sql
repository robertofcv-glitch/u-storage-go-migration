-- Approved initial assisted-draft ownership only. No backfill, permission grants,
-- startup installation or production execution. Requires reviewed 0017/0064/0072.
-- The application locks/revalidates selected-role authority in the same transaction.
CREATE OR REPLACE FUNCTION assisted_initial_owner_allowed(q quotes)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT coalesce(
   q.is_partial IS TRUE AND q.quote_origin = 'assisted'
   AND q.follow_up_owner_id = q.acting_employee_id
   AND q.follow_up_owner_id = q.created_by_admin_id
   AND q.follow_up_owner_id = nullif(current_setting('app.quote_actor',true),'')
   AND q.follow_up_owner_id = nullif(current_setting('app.assisted_initial_owner',true),'')
   AND EXISTS (
     SELECT 1 FROM users u
     JOIN user_roles ur ON ur.user_id=u.id AND ur.is_active=true
     JOIN platform_roles r ON r.slug=ur.role AND r.is_active=true
     JOIN platform_role_modules m ON m.role_id=r.id
     WHERE u.id=q.follow_up_owner_id AND u.is_active=true
       AND r.slug=nullif(current_setting('app.assisted_initial_role',true),'')
       AND m.module_key IN ('module:quotes','*')
       AND EXISTS (SELECT 1 FROM user_roles a
         WHERE a.user_id=u.id AND a.role='admin' AND a.is_active=true)
   ), false)
$$;

DO $$ DECLARE body text; anchor text; replacement text; BEGIN
 body:=pg_get_functiondef('guard_quote_commercial_write()'::regprocedure);
 IF position('-- assisted_initial_owner_only' in body)>0 THEN RETURN; END IF;
 -- Read-only production inspection matched this reviewed prerequisite. Stop
 -- rather than guessing if another release has changed the installed function.
 IF md5(body) <> 'c1a7439b31fdd311607a0c64116dad50' THEN
   RAISE EXCEPTION 'Commercial guard prerequisite differs; review before installing';
 END IF;
 IF position('-- review_entry_evidence_branches' in body)=0 THEN
   RAISE EXCEPTION 'Reviewed commercial guard prerequisite required';
 END IF;
 anchor:='THEN RAISE EXCEPTION ''Owner must be an active eligible quote administrator''; END IF;';
 replacement:='THEN
      -- assisted_initial_owner_only
      IF TG_OP = ''INSERT'' THEN
        IF NOT assisted_initial_owner_allowed(NEW) THEN
          RAISE EXCEPTION ''Owner must be an active eligible quote administrator'';
        END IF;
      ELSE
        RAISE EXCEPTION ''Owner must be an active eligible quote administrator'';
      END IF;
    END IF;';
 IF (length(body)-length(replace(body,anchor,'')))/length(anchor) <> 1 THEN
   RAISE EXCEPTION 'Commercial owner guard differs; review before installing';
 END IF;
 EXECUTE replace(body,anchor,replacement);
END $$;

UPDATE platform_roles
SET name = 'Admin',
    updated_at = now()
WHERE slug = 'legacy_admin'
  AND updated_by IS NULL
  AND name = 'Legacy Admin';
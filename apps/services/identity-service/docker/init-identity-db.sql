SELECT 'CREATE DATABASE minka_identity'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'minka_identity')
\gexec

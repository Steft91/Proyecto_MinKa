SELECT 'CREATE DATABASE minka_registration'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'minka_registration')
\gexec

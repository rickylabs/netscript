CREATE ROLE w0 LOGIN PASSWORD :'password';
CREATE TABLE w0_probe (value text);
INSERT INTO w0_probe VALUES ('W0_ROW');
GRANT SELECT ON w0_probe TO w0;

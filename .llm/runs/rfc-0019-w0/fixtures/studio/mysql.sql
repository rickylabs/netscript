CREATE DATABASE w0;
CREATE TABLE w0.w0_probe (value varchar(64));
INSERT INTO w0.w0_probe VALUES ('w0-authenticated-row');
CREATE USER 'w0'@'127.0.0.1' IDENTIFIED BY 'W0_SECRET';
GRANT SELECT ON w0.* TO 'w0'@'127.0.0.1';

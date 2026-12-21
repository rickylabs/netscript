CREATE TABLE w0_authors (id int PRIMARY KEY);
CREATE TABLE w0_posts (id int PRIMARY KEY, author int REFERENCES w0_authors(id));
INSERT INTO w0_authors VALUES (1),(2),(3),(4);
INSERT INTO w0_posts VALUES (11,1),(21,2),(31,3),(32,3),(41,4);

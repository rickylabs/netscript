set -euo pipefail
umask 077
export W0_PASSWORD="Aa9_$(openssl rand -hex 16)"
case "$ENGINE" in
  postgres)
    install -d -o postgres -g postgres /tmp/pg
    runuser -u postgres -- initdb -D /tmp/pg --auth-local=trust --auth-host=scram-sha-256 >/dev/null
    runuser -u postgres -- pg_ctl -D /tmp/pg -o "-k /tmp -h 127.0.0.1" -w start >/dev/null
    psql -v ON_ERROR_STOP=1 -h /tmp -U postgres -v password="$W0_PASSWORD" -f postgres.sql >/dev/null
    export DATABASE_URL="postgresql://w0:$W0_PASSWORD@127.0.0.1:5432/postgres?sslmode=disable"
    PGPASSWORD="$W0_PASSWORD" psql -h 127.0.0.1 -U w0 postgres -Atc 'SELECT * FROM w0_probe' | grep -qx w0-authenticated-row ;;
  mysql)
    install -d -o mysql -g mysql /tmp/mysql
    mysqld --initialize-insecure --user=mysql --datadir=/tmp/mysql
    mysqld --user=mysql --datadir=/tmp/mysql --socket=/tmp/mysql.sock --pid-file=/tmp/mysql.pid --bind-address=127.0.0.1 &
    timeout 60 bash -c 'until mysql --socket=/tmp/mysql.sock -uroot -e "SELECT 1" &>/dev/null; do sleep .25; done'
    sed "s/W0_SECRET/$W0_PASSWORD/g" mysql.sql | mysql --socket=/tmp/mysql.sock -uroot
    export DATABASE_URL="mysql://w0:$W0_PASSWORD@127.0.0.1:3306/w0"
    MYSQL_PWD="$W0_PASSWORD" mysql -h127.0.0.1 -uw0 -N -e 'SELECT * FROM w0.w0_probe' | grep -qx w0-authenticated-row ;;
  mssql)
    export MSSQL_SA_PASSWORD="Aa9_$(openssl rand -hex 16)" SQLCMDPASSWORD=""
    export SQLCMDPASSWORD="$MSSQL_SA_PASSWORD"
    /opt/mssql/bin/sqlservr >/tmp/sqlserver.log &
    timeout 90 bash -c 'until sqlcmd -C -S 127.0.0.1 -U sa -Q "SELECT 1" &>/dev/null; do sleep .25; done'
    sed "s/W0_SECRET/$W0_PASSWORD/g" mssql.sql | sqlcmd -C -S 127.0.0.1 -U sa -b
    export DATABASE_URL="mssql://w0:$W0_PASSWORD@127.0.0.1:1433/master?trustServerCertificate=true"
    SQLCMDPASSWORD="$W0_PASSWORD" sqlcmd -C -S 127.0.0.1 -U w0 -b -Q 'SELECT * FROM w0_probe' | grep -q w0-authenticated-row
    unset MSSQL_SA_PASSWORD SQLCMDPASSWORD ;;
  sqlite)
    sqlite3 -bail /tmp/w0.db <sqlite.sql
    sqlite3 /tmp/w0.db 'SELECT * FROM w0_probe' | grep -qx w0-authenticated-row
    export DATABASE_URL=/tmp/w0.db ;;
  *) exit 2 ;;
esac
exec timeout 45 node offline.mjs "$@"

set -euo pipefail
umask 077
# A static UI or a stale result from another run must not satisfy the read.
W0_PASSWORD="Aa9_$(openssl rand -hex 16)"
W0_ROW="w0-$(openssl rand -hex 16)"
[[ "$W0_ROW" =~ ^w0-[[:xdigit:]]{32}$ ]]
seed() {
  sed "s/W0_SECRET/$W0_PASSWORD/g;s/W0_ROW/$W0_ROW/g" "$ENGINE.sql"
}
case "$ENGINE" in
  postgres)
    install -d -o postgres -g postgres /tmp/pg
    runuser -u postgres -- initdb -D /tmp/pg --auth-local=trust --auth-host=scram-sha-256 >/dev/null
    runuser -u postgres -- pg_ctl -D /tmp/pg -o "-k /tmp -h 127.0.0.1" -w start >/dev/null
    seed | psql -v ON_ERROR_STOP=1 -h /tmp -U postgres -v password="$W0_PASSWORD" -f - >/dev/null
    export DATABASE_URL="postgresql://w0:$W0_PASSWORD@127.0.0.1:5432/postgres?sslmode=disable"
    PGPASSWORD="$W0_PASSWORD" psql -h 127.0.0.1 -U w0 postgres -Atc 'SELECT * FROM w0_probe' | grep -Fx "$W0_ROW" >/dev/null ;;
  mysql)
    install -d -o mysql -g mysql /tmp/mysql
    mysqld --initialize-insecure --user=mysql --datadir=/tmp/mysql
    mysqld --user=mysql --datadir=/tmp/mysql --socket=/tmp/mysql.sock --pid-file=/tmp/mysql.pid --bind-address=127.0.0.1 &
    timeout 60 bash -c 'until mysql --socket=/tmp/mysql.sock -uroot -e "SELECT 1" &>/dev/null; do sleep .25; done'
    seed | mysql --socket=/tmp/mysql.sock -uroot
    export DATABASE_URL="mysql://w0:$W0_PASSWORD@127.0.0.1:3306/w0"
    MYSQL_PWD="$W0_PASSWORD" mysql -h127.0.0.1 -uw0 -N -e 'SELECT * FROM w0.w0_probe' | grep -Fx "$W0_ROW" >/dev/null ;;
  mssql)
    export MSSQL_SA_PASSWORD="Aa9_$(openssl rand -hex 16)" SQLCMDPASSWORD=""
    export SQLCMDPASSWORD="$MSSQL_SA_PASSWORD"
    /opt/mssql/bin/sqlservr >/tmp/sqlserver.log &
    timeout 90 bash -c 'until sqlcmd -C -S 127.0.0.1 -U sa -Q "SELECT 1" &>/dev/null; do sleep .25; done'
    seed | sqlcmd -C -S 127.0.0.1 -U sa -b
    export DATABASE_URL="mssql://w0:$W0_PASSWORD@127.0.0.1:1433/master?trustServerCertificate=true"
    SQLCMDPASSWORD="$W0_PASSWORD" sqlcmd -C -S 127.0.0.1 -U w0 -b -W -h -1 -Q 'SET NOCOUNT ON; SELECT * FROM w0_probe' | tr -d '\r' | grep -Fx "$W0_ROW" >/dev/null
    unset MSSQL_SA_PASSWORD SQLCMDPASSWORD ;;
  sqlite)
    seed | sqlite3 -bail /tmp/w0.db
    sqlite3 /tmp/w0.db 'SELECT * FROM w0_probe' | grep -Fx "$W0_ROW" >/dev/null
    export DATABASE_URL=/tmp/w0.db ;;
  *) exit 2 ;;
esac
exec timeout 45 node offline.mjs "$@" 3<<<"$W0_ROW"

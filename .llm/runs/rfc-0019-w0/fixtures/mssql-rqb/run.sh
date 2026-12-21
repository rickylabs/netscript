set -euo pipefail
umask 077
export MSSQL_SA_PASSWORD="Aa9_$(openssl rand -hex 16)"
export SQLCMDPASSWORD="$MSSQL_SA_PASSWORD"
/opt/mssql/bin/sqlservr >/tmp/sqlserver.log 2>&1 &
timeout 90 bash -c 'until sqlcmd -C -S 127.0.0.1 -U sa -Q "SELECT 1" &>/dev/null; do sleep .25; done'
sqlcmd -C -S 127.0.0.1 -U sa -b -Q 'CREATE DATABASE w0'
export W0_MSSQL_URL="mssql://sa:$MSSQL_SA_PASSWORD@127.0.0.1:1433/w0?trustServerCertificate=true"
unset MSSQL_SA_PASSWORD SQLCMDPASSWORD
exec timeout 45 node --experimental-strip-types compare.mts

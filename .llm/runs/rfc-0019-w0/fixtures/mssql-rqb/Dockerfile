ARG RUNNER
FROM ${RUNNER}
USER root
WORKDIR /w0
COPY studio/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY mssql-rqb/compare.ts ./compare.mts
COPY mssql-rqb/relations.sql mssql-rqb/run.sh ./
ENTRYPOINT ["bash","run.sh"]

# Run resource leak report

Generated: 2026-12-22T06:56:51.863Z
Worktree: `/home/agent/.t3/worktrees/repo/feat-drizzle-v1-010-b6c61c7d4323e9b9`
Aspire probe: ok
Docker probe: failed — docker ps failed (1): Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?
Volumes probe: failed — docker volume ls failed (1): Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?
Networks probe: failed — docker network ls failed (1): Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?
Process probe: ok

## apphost: /home/agent/projects/deploy-observe-uncompressed-20261113/repo/aspire/apphost.ts (pid 262374)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: unknown
- Stale: false
- User command: `aspire stop --apphost '/home/agent/projects/deploy-observe-uncompressed-20261113/repo/aspire/apphost.ts' --non-interactive --nologo`

## apphost: /home/agent/projects/ledgerline/worktrees/n5-preview-redesign-aafd6f6a/aspire/apphost.mts (pid 2954256)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: unknown
- Stale: false
- User command: `aspire stop --apphost '/home/agent/projects/ledgerline/worktrees/n5-preview-redesign-aafd6f6a/aspire/apphost.mts' --non-interactive --nologo`

## process: /home/agent/.local/share/mise/installs/aspire/13.5.3/aspire run --non-interactive --apphost /home/agent/projects/deploy-observe-uncompressed-20261113/repo/aspire/apphost.ts --log-file /home/agent/.aspire/logs/cli_20261220T080521604_detach-child_70c12241c0f247f69b2f6657addf332d.log --log-level None (pid 262352)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168687000 ms
- Stale: true
- User command: `kill -TERM '262352'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/managed/aspire-managed server --contentRoot /home/agent/projects/deploy-observe-uncompressed-20261113/repo/aspire/.aspire/integrations/apphosts/eecc879081a3 (pid 262374)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168687000 ms
- Stale: true
- User command: `kill -TERM '262374'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp start-apiserver --monitor 262374 --kubeconfig /ephemeral/tmp/aspire-dcp15L97y/kubeconfig --tls-cert-thumbprint B61BC460D594D5C0EF406F52A03D4577A49D1DFC --tls-cert-file /home/agent/.aspire/dev-certs/https/6F03282E49E0C2CE1D973527276E709279C362F311F2F0A59C955B8F2174A329.crt --tls-key-file /home/agent/.aspire/dev-certs/https/6F03282E49E0C2CE1D973527276E709279C362F311F2F0A59C955B8F2174A329.key (pid 262948)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168679000 ms
- Stale: true
- User command: `kill -TERM '262948'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp run-controllers --kubeconfig /ephemeral/tmp/aspire-dcp15L97y/kubeconfig --notification-socket /home/agent/.cache/dcp/dcp-notify-sock-cjqjzfap --monitor 262948 --monitor-identity-time 0001-01-07T02:14:58.470Z (pid 262975)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168679000 ms
- Stale: true
- User command: `kill -TERM '262975'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 263067 --child-identity-time 0001-01-07T02:14:58.910Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 263069)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168679000 ms
- Stale: true
- User command: `kill -TERM '263069'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 263104 --child-identity-time 0001-01-07T02:14:59.020Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 263105)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168678000 ms
- Stale: true
- User command: `kill -TERM '263105'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 263106 --child-identity-time 0001-01-07T02:14:59.020Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 263124)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168678000 ms
- Stale: true
- User command: `kill -TERM '263124'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/managed/aspire-managed dashboard (pid 263125)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168678000 ms
- Stale: true
- User command: `kill -TERM '263125'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 263125 --child-identity-time 0001-01-07T02:14:59.030Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 263126)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168678000 ms
- Stale: true
- User command: `kill -TERM '263126'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 263123 --child-identity-time 0001-01-07T02:14:59.030Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 263128)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168678000 ms
- Stale: true
- User command: `kill -TERM '263128'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-container --containerID be2735b0608fa9a42221b8fa82dd15002034be645e43debba97171a4ce5bb213 --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 263429)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168677000 ms
- Stale: true
- User command: `kill -TERM '263429'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-container --containerID 4064869d7589db71d1724bfeafb94b6646d7b96826bb8c364018c9839165d367 --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 263461)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168677000 ms
- Stale: true
- User command: `kill -TERM '263461'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267786 --child-identity-time 0001-01-07T02:16:59.640Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267787)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267787'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267785 --child-identity-time 0001-01-07T02:16:59.640Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267788)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267788'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267789 --child-identity-time 0001-01-07T02:16:59.650Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267790)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267790'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267834 --child-identity-time 0001-01-07T02:16:59.670Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267839)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267839'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267840 --child-identity-time 0001-01-07T02:16:59.670Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267841)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267841'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267860 --child-identity-time 0001-01-07T02:16:59.690Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267877)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267877'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267910 --child-identity-time 0001-01-07T02:16:59.730Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267924)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267924'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267909 --child-identity-time 0001-01-07T02:16:59.730Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267954)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267954'`

## process: /home/agent/.aspire/versions/13.5.3_b5f143315ffb6968ea939a9978797a5b20e4c688-9c44730df5df187c/dcp/dcp monitor-process --child 267923 --child-identity-time 0001-01-07T02:16:59.740Z --monitor 262975 --monitor-identity-time 0001-01-07T02:14:58.550Z (pid 267955)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 168558000 ms
- Stale: true
- User command: `kill -TERM '267955'`

## process: /home/agent/.aspire/versions/17.0.0_2d325b13709752ba6d9a943635c5e2940a2530c0-43f44d06840fbc45/dcp/dcp monitor-process --child 2703610 --child-identity-time 0001-01-06T18:51:26.140Z --monitor 2956424 --monitor-identity-time 0001-01-02T11:41:49.690Z (pid 2703612)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 195291000 ms
- Stale: true
- User command: `kill -TERM '2703612'`

## process: /home/agent/.local/share/mise/installs/aspire/17.0.0/aspire run --non-interactive --apphost /home/agent/projects/ledgerline/worktrees/n5-preview-redesign-aafd6f6a/aspire/apphost.mts --log-file /home/agent/.aspire/logs/cli_20261215T173209567_detach-child_39968d4630ef43b6a799e1cffa9874b0.log --isolated (pid 2954159)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566680000 ms
- Stale: true
- User command: `kill -TERM '2954159'`

## process: /home/agent/.aspire/versions/17.0.0_2d325b13709752ba6d9a943635c5e2940a2530c0-43f44d06840fbc45/managed/aspire-managed server --contentRoot /home/agent/projects/ledgerline/worktrees/n5-preview-redesign-aafd6f6a/aspire/.aspire/integrations/apphosts/40c741026bab (pid 2954256)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566679000 ms
- Stale: true
- User command: `kill -TERM '2954256'`

## process: /home/agent/.local/share/mise/installs/aspire/17.0.0/aspire run --non-interactive --apphost /home/agent/projects/ledgerline/worktrees/n5-preview-redesign-aafd6f6a/aspire/apphost.mts --log-file /home/agent/.aspire/logs/cli_20261215T173209567_detach-child_39968d4630ef43b6a799e1cffa9874b0.log --isolated (pid 2955839)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566671000 ms
- Stale: true
- User command: `kill -TERM '2955839'`

## process: /home/agent/.aspire/versions/17.0.0_2d325b13709752ba6d9a943635c5e2940a2530c0-43f44d06840fbc45/dcp/dcp start-apiserver --monitor 2954256 --kubeconfig /tmp/aspire-dcpSrvm66/kubeconfig --tls-cert-thumbprint B61BC460D594D5C0EF406F52A03D4577A49D1DFC --tls-cert-file /home/agent/.aspire/dev-certs/https/6F03282E49E0C2CE1D973527276E709279C362F311F2F0A59C955B8F2174A329.crt --tls-key-file /home/agent/.aspire/dev-certs/https/6F03282E49E0C2CE1D973527276E709279C362F311F2F0A59C955B8F2174A329.key (pid 2956360)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566668000 ms
- Stale: true
- User command: `kill -TERM '2956360'`

## process: /home/agent/.aspire/versions/17.0.0_2d325b13709752ba6d9a943635c5e2940a2530c0-43f44d06840fbc45/dcp/dcp run-controllers --kubeconfig /tmp/aspire-dcpSrvm66/kubeconfig --notification-socket /home/agent/.cache/dcp/dcp-notify-sock-evcoblya --monitor 2956360 --monitor-identity-time 0001-01-02T11:41:49.560Z (pid 2956424)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566668000 ms
- Stale: true
- User command: `kill -TERM '2956424'`

## process: /home/agent/.aspire/versions/17.0.0_2d325b13709752ba6d9a943635c5e2940a2530c0-43f44d06840fbc45/dcp/dcp monitor-process --child 2956495 --child-identity-time 0001-01-02T11:41:50.280Z --monitor 2956424 --monitor-identity-time 0001-01-02T11:41:49.690Z (pid 2956496)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566667000 ms
- Stale: true
- User command: `kill -TERM '2956496'`

## process: /home/agent/.aspire/versions/17.0.0_2d325b13709752ba6d9a943635c5e2940a2530c0-43f44d06840fbc45/dcp/dcp monitor-process --child 2956497 --child-identity-time 0001-01-02T11:41:50.290Z --monitor 2956424 --monitor-identity-time 0001-01-02T11:41:49.690Z (pid 2956498)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566667000 ms
- Stale: true
- User command: `kill -TERM '2956498'`

## process: /home/agent/.aspire/versions/17.0.0_2d325b13709752ba6d9a943635c5e2940a2530c0-43f44d06840fbc45/dcp/dcp monitor-process --child 2956500 --child-identity-time 0001-01-02T11:41:50.290Z --monitor 2956424 --monitor-identity-time 0001-01-02T11:41:49.690Z (pid 2956501)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566667000 ms
- Stale: true
- User command: `kill -TERM '2956501'`

## process: /home/agent/.aspire/versions/17.0.0_2d325b13709752ba6d9a943635c5e2940a2530c0-43f44d06840fbc45/dcp/dcp monitor-process --child 2957288 --child-identity-time 0001-01-02T11:41:52.580Z --monitor 2956424 --monitor-identity-time 0001-01-02T11:41:49.690Z (pid 2957289)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 566665000 ms
- Stale: true
- User command: `kill -TERM '2957289'`

## process: /home/agent/.local/aspire/aspire ps --format Json (pid 3506567)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 0 ms
- Stale: false
- User command: `kill -TERM '3506567'`

## process: /home/agent/.local/share/mise/installs/aspire/13.5.3/aspire describe --follow --apphost /home/agent/projects/deploy-observe-uncompressed-20261113/repo/aspire/apphost.ts --format Json --non-interactive --nologo (pid 4019516)

- Ownership: `unproven`
- Apparent owner: `unknown`
- Age: 44856000 ms
- Stale: true
- User command: `kill -TERM '4019516'`


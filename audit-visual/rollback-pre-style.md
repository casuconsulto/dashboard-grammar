# rollback: visual parity + theme facility (2026-12-29)

pre-style store backup on ec2:
`/home/ubuntu/dashboard-grammar/data/store.json.bak-2026-12-29-0731-pre-style`
(taken with the unit stopped, before `apply-oz-prod-style`;
changed=true, theme=hub, title=oz's muse dash, battery title).

style-only rollback (content untouched):
- builder theme editor: apply built-in `default`, or
- `PUT /api/theme {"theme":"default"}` as oz (wiring class), or
- host-side, unit stopped:
  `STORE_PATH=/home/ubuntu/dashboard-grammar/data/store.json /home/ubuntu/.bun/bin/bun src/server.js set-theme oz default`
  then start the unit.

store rollback: stop `dashboard-grammar`, copy the pre-style
backup over `data/store.json`, start the unit, verify `/healthz`
and `/view/oz`.

code rollback: redeploy previous commit via deploy-budget driver
(service channel), or revert 7d2284d + 3a84c03 and redeploy.

canonical-host rollback (old stack): dated caddy backup route in
README "rollback (canonical flip)" — restore
`/etc/caddy/Caddyfile.bak-2026-12-29-0705-pre-grammar-flip`,
validate, reload, verify served-from prod.

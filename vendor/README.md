# Vendored dependencies

| File | Source | Licence | SHA-256 |
|---|---|---|---|
| mdl/material.blue-light_blue.min.css | npm `material-design-lite@1.3.0` (dist) via jsDelivr | Apache-2.0 | 11618fa8b3467911399050a90f72da7417fb43fe9487a20a74a314fd4b3cf97e |
| mdl/material.min.js | npm `material-design-lite@1.3.0` (dist) via jsDelivr | Apache-2.0 | 3c27eee3e7e742ba78c0d9956e337579a5f82db3af39e8da6f450e8632decebc |

Upstream loaded these from code.getmdl.io, plus Google Fonts (Material Icons) and date-fns from jsDelivr.
Fonts and date-fns were dropped (one icon replaced by "✕", dates use `toLocaleString`).
Verify: `shasum -a 256 vendor/mdl/*`

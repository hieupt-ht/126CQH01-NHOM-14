# MindAR image tracking
Browser distribution from `mind-ar@1.2.5`, published by hiukim under MIT.
Source: https://www.npmjs.com/package/mind-ar/v/1.2.5

Only the image-tracking entry point and the two chunks it imports are included.
This avoids installing the package's native Node canvas dependency in the frontend build.
The shipped library is loaded on demand. Its upstream license is in LICENSE and the
distribution retains its embedded third-party license notices.
Browser adaptations replace Node-only fetch and text encoding fallbacks. The
compiler propagates errors and terminates its worker after compilation.

## Verify the vendored distribution

Download the published `mind-ar@1.2.5` tarball and extract its `package/dist`
directory. The SHA-256 checksums below are for the upstream files before any
local edits.

| Upstream file | SHA-256 |
| --- | --- |
| `controller-mGt1s8dJ.js` | `98a90806c01077a46fc5a3daddc6441ac9d61c5b85b3cc09d3f0b2087d228713` |
| `mindar-image.prod.js` | `a21eef9a98ed73aee589a219b35e580c50b501c6f50f88d6eed16dcef9b8dec2` |
| `ui-fBadYuor.js` | `aed9538fec28fecfb0a564da48fbf053ac2549d3314746e67182d381b3a24c31` |

Only the controller JavaScript differs. To reproduce the vendored controller,
run `git apply --unidiff-zero /path/to/browser-adaptations.patch` from the
extracted `package/dist` directory. The patch replaces Node-only fallbacks
with browser APIs, preserves compilation errors, and terminates the compiler
worker when it completes or errors. The other two JavaScript files match
upstream. When verifying the patched controller against a Windows checkout,
compare with LF line endings. The TypeScript declaration is local to this project.

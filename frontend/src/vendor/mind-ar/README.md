# MindAR image tracking
Browser distribution from `mind-ar@1.2.5`, published by hiukim under MIT.
Source: https://www.npmjs.com/package/mind-ar/v/1.2.5

Only the image-tracking entry point and the two chunks it imports are included.
This avoids installing the package's native Node canvas dependency in the frontend build.
The shipped library is loaded on demand. Its upstream license is in LICENSE and the
distribution retains its embedded third-party license notices.
Browser adaptations replace Node-only fetch and text encoding fallbacks. The
compiler propagates errors and terminates its worker after compilation.

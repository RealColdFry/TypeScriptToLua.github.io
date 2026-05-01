// path-browserify's `win32` is null; tstl reads `path.win32.normalize`.
const path = require("path-browserify");
const shim = { ...path };
shim.posix = shim;
shim.win32 = shim;
module.exports = shim;
module.exports.default = shim;

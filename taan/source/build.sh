#!/bin/sh
# Builds the site into dist/
set -e; cd "$(dirname "$0")"; rm -rf dist; mkdir -p dist/fonts; cp public/* dist/
cp node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wdth-normal.woff2 dist/fonts/instrument.woff2
cp node_modules/@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-400-normal.woff2 dist/fonts/nastaliq.woff2
npx esbuild src/app.js --bundle --minify --format=esm --target=es2020 --outfile=dist/app.js
npx esbuild src/encoder.js --bundle --minify --format=iife --target=es2020 --outfile=dist/encoder.js
V=$(cat dist/app.js dist/style.css dist/encoder.js | md5sum | cut -c1-8)
sed -i "s/app\.js\"/app.js?v=$V\"/; s/style\.css\"/style.css?v=$V\"/" dist/index.html
sed -i "s/encoder\.js\"/encoder.js?v=$V\"/" dist/app.js

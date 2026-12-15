#!/bin/sh
# Cut the catalogue pages that catalog.mjs links to. Run from the repository root with Poppler installed.
set -e
mkdir -p public/showroom/pages
cut() { for page in $3; do pdftocairo -pdf -f $page -l $page "public/$2" public/showroom/pages/$1-$page.pdf; done; }
cut wall 'Kajaria Ceramics wall_north_east.pdf' '22 45 56 115 133 156'
cut floor 'Kajaria Eternity fullbody-catalogue-60x120-80x80-60x60.pdf' '5 7 9 11 18 23'
cut fixture 'Cera Senator Catalogue October 2024_3.pdf' '29 32'

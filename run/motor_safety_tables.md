# Cross-world checks · gain 1.5 compared with frozen v12

NaN events 0, hard clips 0. K32 is held-out accuracy in percent. Movement scores sum eight rounds. Stuck measures displacement below ten pixels over 30 ticks. Beacon windows reset at trial boundaries.

## bug

|N|Outputs|Gain|Score|H2|Wall %|Stuck %|Firing %|Active %|Motor share %|
|---|---|---|---|---|---|---|---|---|---|
|128|3|0|23.50|15.56|22.48|25.01|4.73|100.00|35.63|
|128|3|1.5|21.94|15.38|16.54|25.94|4.53|100.00|36.85|
|256|3|0|21.69|13.31|18.77|28.37|4.17|100.00|36.65|
|256|3|1.5|26.75|17.00|16.97|28.40|4.11|99.98|36.80|
|512|3|0|25.88|15.81|18.89|28.45|3.79|100.00|36.77|
|512|3|1.5|25.81|17.13|17.31|31.80|3.77|100.00|36.94|

|Contrast|Seeds|Mean change|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|bug 128 candidate − birth score|16|-1.56|-6.38 to 3.38|5-11-0|
|bug 128 candidate − birth h2|16|-0.19|-5.31 to 5.13|6-9-1|
|bug 128 candidate − birth contact|16|-5.94|-9.37 to -2.53|5-11-0|
|bug 128 candidate − birth stuck|16|0.93|-3.06 to 5.44|6-10-0|
|bug 256 candidate − birth score|16|5.06|1.19 to 8.75|12-3-1|
|bug 256 candidate − birth h2|16|3.69|0.63 to 6.94|10-6-0|
|bug 256 candidate − birth contact|16|-1.80|-4.69 to 0.97|6-10-0|
|bug 256 candidate − birth stuck|16|0.02|-3.42 to 3.35|9-7-0|
|bug 512 candidate − birth score|16|-0.06|-5.69 to 5.69|6-9-1|
|bug 512 candidate − birth h2|16|1.31|-0.88 to 3.50|9-7-0|
|bug 512 candidate − birth contact|16|-1.58|-5.00 to 1.98|6-10-0|
|bug 512 candidate − birth stuck|16|3.35|-1.28 to 7.88|10-6-0|

## beacon

|N|Outputs|Gain|Score|H2|Wall %|Stuck %|Firing %|Active %|Motor share %|
|---|---|---|---|---|---|---|---|---|---|
|128|2|0|30.69|18.75|3.53|0.09|3.51|100.00|50.55|
|128|2|1.5|20.63|14.44|3.89|0.12|3.36|100.00|50.34|
|256|2|0|50.75|31.06|2.47|0.10|3.60|100.00|50.27|
|256|2|1.5|35.81|23.88|1.98|0.04|3.44|100.00|50.23|
|512|2|0|39.88|24.06|3.35|0.11|3.39|100.00|50.51|
|512|2|1.5|32.94|21.63|2.75|0.07|3.33|100.00|50.47|

|Contrast|Seeds|Mean change|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|beacon 128 candidate − birth score|16|-10.06|-19.00 to -0.44|4-12-0|
|beacon 128 candidate − birth h2|16|-4.31|-10.50 to 2.69|5-11-0|
|beacon 128 candidate − birth contact|16|0.36|-1.01 to 1.73|9-7-0|
|beacon 128 candidate − birth stuck|16|0.03|-0.05 to 0.12|7-8-1|
|beacon 256 candidate − birth score|16|-14.94|-29.25 to -0.81|5-11-0|
|beacon 256 candidate − birth h2|16|-7.19|-16.56 to 2.06|6-10-0|
|beacon 256 candidate − birth contact|16|-0.48|-1.30 to 0.34|7-9-0|
|beacon 256 candidate − birth stuck|16|-0.06|-0.14 to 0.01|3-9-4|
|beacon 512 candidate − birth score|16|-6.94|-17.94 to 3.19|7-8-1|
|beacon 512 candidate − birth h2|16|-2.44|-10.13 to 5.06|9-7-0|
|beacon 512 candidate − birth contact|16|-0.60|-1.69 to 0.59|3-13-0|
|beacon 512 candidate − birth stuck|16|-0.04|-0.11 to 0.02|5-9-2|

## K32

|N|Outputs|Gain|Score|Early %|Late %|Pass /16|Firing %|Active %|Motor share %|
|---|---|---|---|---|---|---|---|---|---|
|256|2|0|78.17|53.03|75.39|8|1.56|73.17|53.13|
|256|2|1.5|77.05|53.42|73.93|3|1.55|73.17|53.21|
|512|2|0|76.66|51.27|74.02|5|1.18|69.48|52.16|
|512|2|1.5|79.15|52.73|76.66|7|1.19|69.48|52.92|

|Contrast|Seeds|Mean change|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|K32 256 candidate − birth score|16|-1.12|-4.54 to 2.44|7-8-1|
|K32 256 candidate − birth early|16|0.39|-2.05 to 2.83|6-6-4|
|K32 256 candidate − birth late|16|-1.46|-4.39 to 1.37|5-9-2|
|K32 512 candidate − birth score|16|2.49|-0.20 to 5.18|11-5-0|
|K32 512 candidate − birth early|16|1.46|-1.95 to 4.88|9-7-0|
|K32 512 candidate − birth late|16|2.64|-1.07 to 6.45|9-7-0|

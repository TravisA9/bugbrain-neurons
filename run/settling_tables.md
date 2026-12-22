# Local settling · 32 paired seeds

Positive differences favor the prototype for score, negative differences favor it for wall contact and immobility. Intervals are 95% paired percentiles, 20,000 draws. W-L-T counts larger, smaller and equal values respectively.

## K32

|N|Mode|Accuracy %|Pass /32|Early %|Late %|Firing %|Active %|Motor share %|
|---|---|---|---|---|---|---|---|---|
|256|birth|72.17|1|50.49|69.82|1.55|72.79|52.71|
|256|fast|76.00|9|51.03|72.51|1.58|72.79|52.80|
|512|birth|75.10|6|50.29|71.39|1.18|68.88|52.73|
|512|fast|76.25|9|50.39|73.39|1.19|68.88|52.84|

|Contrast|Seeds|Mean Δ|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|256 fast − birth score|32|3.83|1.07 to 6.49|22-10-0|
|256 fast − birth early|32|0.54|-0.10 to 1.17|11-8-13|
|256 fast − birth late|32|2.69|-0.15 to 5.32|20-9-3|
|512 fast − birth score|32|1.15|-1.66 to 4.08|18-13-1|
|512 fast − birth early|32|0.10|-0.59 to 0.78|8-6-18|
|512 fast − birth late|32|2.00|-0.54 to 4.54|18-12-2|

## bug

|N|Mode|Reward|H2|Firing %|Active %|Motor share %|Wall %|Low displacement %|Legacy stkPct|
|---|---|---|---|---|---|---|---|---|---|
|128|birth|21.25|11.78|4.81|100.00|35.58|21.66|25.15|25.15|
|128|fast|20.84|11.50|4.80|100.00|35.88|20.81|25.56|25.56|
|256|birth|23.00|15.72|4.18|100.00|36.74|20.65|27.77|27.77|
|256|fast|23.34|15.69|4.20|100.00|37.01|19.93|28.24|28.24|
|512|birth|22.56|13.22|3.76|100.00|36.96|18.69|29.00|29.00|
|512|fast|25.00|14.44|3.76|100.00|36.85|19.04|29.00|29.00|

|Contrast|Seeds|Mean Δ|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|128 fast − birth score|32|-0.41|-2.25 to 1.38|3-5-24|
|128 fast − birth contact|32|-0.86|-2.23 to 0.01|2-6-24|
|128 fast − birth stuck|32|0.42|-0.89 to 1.79|5-3-24|
|256 fast − birth score|32|0.34|-1.81 to 2.44|7-5-20|
|256 fast − birth contact|32|-0.72|-2.13 to 0.47|4-8-20|
|256 fast − birth stuck|32|0.47|-0.77 to 2.07|5-7-20|
|512 fast − birth score|32|2.44|-0.22 to 5.28|13-7-12|
|512 fast − birth contact|32|0.35|-1.44 to 2.07|13-9-10|
|512 fast − birth stuck|32|0.00|-1.72 to 1.66|14-8-10|

## beacon

|N|Mode|Reward|H2|Firing %|Active %|Motor share %|Wall %|Low displacement %|Legacy stkPct|
|---|---|---|---|---|---|---|---|---|---|
|128|birth|35.47|20.56|3.62|100.00|50.46|3.42|0.12|0.39|
|128|fast|37.97|24.75|3.70|100.00|50.40|3.14|0.12|0.37|
|256|birth|41.44|27.38|3.47|100.00|50.51|3.38|0.11|0.38|
|256|fast|42.69|28.19|3.55|100.00|50.39|3.05|0.10|0.37|
|512|birth|38.41|24.25|3.34|100.00|50.49|3.53|0.13|0.38|
|512|fast|41.84|25.38|3.39|100.00|50.40|3.21|0.13|0.36|

|Contrast|Seeds|Mean Δ|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|128 fast − birth score|32|2.50|-3.28 to 8.38|15-14-3|
|128 fast − birth contact|32|-0.28|-0.93 to 0.31|16-14-2|
|128 fast − birth stuck|32|-0.00|-0.05 to 0.04|17-9-6|
|256 fast − birth score|32|1.25|-5.13 to 7.88|12-17-3|
|256 fast − birth contact|32|-0.33|-1.07 to 0.29|12-17-3|
|256 fast − birth stuck|32|-0.01|-0.05 to 0.03|15-10-7|
|512 fast − birth score|32|3.44|-3.41 to 10.03|16-10-6|
|512 fast − birth contact|32|-0.32|-1.07 to 0.38|12-16-4|
|512 fast − birth stuck|32|-0.00|-0.09 to 0.08|9-13-10|

Movement NaN events 0, clips 0.

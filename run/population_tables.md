# Population isolation · paired diagnostic tables

All means use 32 seeds. Early and late cover the first and last 64 training presentations. Test diagnostics use the 128 frozen presentations. Firing is spikes per 100 hidden neuron-substeps. Active is the percentage of hidden neurons firing at least once. Motor share is the percentage of all output spikes from the most active output.

## N = 256

|Thresholds|Test %|Pass /32|Pass %|Early %|Late %|Firing|Active %|Motor share %|Ties %|
|---|---|---|---|---|---|---|---|---|---|
|Birth|75.05|8|25.00|48.44|71.14|1.54|74.06|53.02|12.55|
|Interface|81.13|22|68.75|51.81|79.00|1.71|74.06|53.28|9.62|
|Stage 1A|75.27|8|25.00|51.51|71.29|1.57|85.01|52.56|12.65|
|Both donor|78.37|16|50.00|54.15|73.97|1.71|84.83|53.00|11.30|
|Both fixed|78.47|10|31.25|52.78|75.54|1.72|84.84|53.04|10.16|

|Contrast|Seeds|Mean pp|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|Interface − Birth|32|6.08|4.39 to 7.79|26-6-0|
|Stage 1A − Birth|32|0.22|-3.10 to 3.78|13-16-3|
|Both donor − Birth|32|3.32|0.49 to 6.37|18-13-1|
|Both fixed − Birth|32|3.42|1.20 to 5.76|20-10-2|
|Interface − Stage 1A|32|5.86|2.88 to 8.81|24-7-1|
|Both donor − Interface|32|-2.76|-5.20 to -0.37|11-18-3|
|Both fixed − Interface|32|-2.66|-4.81 to -0.44|6-22-4|
|Both fixed − Both donor|32|0.10|-2.12 to 2.34|14-17-1|

## N = 512

|Thresholds|Test %|Pass /32|Pass %|Early %|Late %|Firing|Active %|Motor share %|Ties %|
|---|---|---|---|---|---|---|---|---|---|
|Birth|76.51|11|34.38|52.15|72.36|1.18|68.91|52.32|11.99|
|Interface|80.54|19|59.38|51.27|78.81|1.24|68.91|52.29|9.77|
|Stage 1A|77.05|11|34.38|50.78|73.78|1.21|75.26|52.51|12.45|
|Both donor|79.39|18|56.25|52.88|76.37|1.28|75.31|52.82|10.72|
|Both fixed|80.76|18|56.25|51.56|76.56|1.28|75.35|52.16|10.18|

|Contrast|Seeds|Mean pp|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|Interface − Birth|32|4.03|1.68 to 6.35|22-8-2|
|Stage 1A − Birth|32|0.54|-2.17 to 3.25|15-17-0|
|Both donor − Birth|32|2.88|0.29 to 5.37|20-11-1|
|Both fixed − Birth|32|4.25|1.98 to 6.52|22-8-2|
|Interface − Stage 1A|32|3.49|1.20 to 5.76|21-10-1|
|Both donor − Interface|32|-1.15|-3.52 to 1.03|15-16-1|
|Both fixed − Interface|32|0.22|-2.54 to 3.03|15-15-2|
|Both fixed − Both donor|32|1.37|-0.73 to 3.39|18-13-1|

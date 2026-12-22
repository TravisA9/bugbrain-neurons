# Development worlds · 32 paired seeds

Scores sum eight 1,500-tick rounds. H2 sums the last four. Original stkPct for Beacon is timeouts per 100 ticks. Stuck is movement under ten pixels over 30 ticks, excluding transitions between Beacon trials. Wall counts ticks with a contact signal. All percentages use all 12,000 ticks, firing and active use all hidden cells. Motor share is the maximum fraction of all output spikes.

## bug

|N|Shift|Score|H2|Firing %|Active %|Motor share %|stkPct|Stuck %|Wall %|
|---|---|---|---|---|---|---|---|---|---|
|128|Birth|19.50|11.91|4.80|100.00|35.81|26.39|26.39|22.95|
|128|Interface|23.22|14.50|5.34|100.00|36.37|25.55|25.55|17.96|
|128|Both fixed|21.38|12.38|6.00|100.00|36.16|27.44|27.44|18.16|
|256|Birth|24.03|14.53|4.12|100.00|36.27|26.98|26.98|20.47|
|256|Interface|23.28|13.41|4.44|100.00|36.78|27.41|27.41|16.80|
|256|Both fixed|21.22|13.84|4.89|100.00|37.00|28.65|28.65|16.20|
|512|Birth|26.84|16.47|3.76|100.00|36.88|28.00|28.00|19.24|
|512|Interface|22.16|13.84|3.88|100.00|36.91|28.97|28.97|15.86|
|512|Both fixed|26.00|15.59|4.34|100.00|35.76|30.34|30.34|15.10|

|Contrast|Seeds|Mean reward Δ|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|128 Interface − Birth|32|3.72|-0.34 to 7.72|19-12-1|
|128 Both fixed − Birth|32|1.88|-1.53 to 5.31|20-12-0|
|128 Both fixed − Interface|32|-1.84|-6.03 to 2.34|15-16-1|
|256 Interface − Birth|32|-0.75|-5.09 to 3.34|17-15-0|
|256 Both fixed − Birth|32|-2.81|-6.78 to 1.09|14-18-0|
|256 Both fixed − Interface|32|-2.06|-7.19 to 3.28|13-19-0|
|512 Interface − Birth|32|-4.69|-9.19 to -0.25|12-20-0|
|512 Both fixed − Birth|32|-0.84|-4.66 to 3.06|14-17-1|
|512 Both fixed − Interface|32|3.84|-0.66 to 8.59|16-16-0|
|Birth 512 − 256|32|2.81|-1.91 to 7.22|19-13-0|
|Interface 512 − 256|32|-1.13|-5.72 to 3.47|15-16-1|
|Both fixed 512 − 256|32|4.78|-0.25 to 9.72|20-12-0|
|Interface change in 512 − 256 gap|32|-3.94|-10.41 to 2.50|11-19-2|
|Both fixed change in 512 − 256 gap|32|1.97|-3.72 to 7.50|19-13-0|

|Contrast|Seeds|Mean pp|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|128 Interface − Birth stuck|32|-0.84|-3.75 to 2.09|13-19-0|
|128 Interface − Birth contact|32|-4.98|-7.69 to -2.28|9-23-0|
|128 Both fixed − Birth stuck|32|1.05|-1.61 to 3.67|18-14-0|
|128 Both fixed − Birth contact|32|-4.78|-7.50 to -2.00|9-23-0|
|256 Interface − Birth stuck|32|0.43|-2.09 to 2.95|17-15-0|
|256 Interface − Birth contact|32|-3.67|-6.59 to -0.81|12-20-0|
|256 Both fixed − Birth stuck|32|1.68|-1.49 to 5.07|15-17-0|
|256 Both fixed − Birth contact|32|-4.27|-6.82 to -1.72|7-25-0|
|512 Interface − Birth stuck|32|0.96|-1.82 to 3.81|18-14-0|
|512 Interface − Birth contact|32|-3.38|-5.55 to -1.25|8-24-0|
|512 Both fixed − Birth stuck|32|2.33|-0.65 to 5.21|20-12-0|
|512 Both fixed − Birth contact|32|-4.14|-6.20 to -1.92|7-25-0|

## beacon

|N|Shift|Score|H2|Firing %|Active %|Motor share %|stkPct|Stuck %|Wall %|
|---|---|---|---|---|---|---|---|---|---|
|128|Birth|33.75|19.53|3.69|100.00|50.35|0.37|0.06|2.87|
|128|Interface|31.06|20.84|3.50|100.00|50.92|0.46|0.29|5.30|
|128|Both fixed|34.06|22.44|3.80|100.00|50.67|0.44|0.25|5.06|
|256|Birth|46.94|27.84|3.53|100.00|50.39|0.36|0.13|3.12|
|256|Interface|48.31|34.06|3.47|100.00|50.63|0.40|0.31|4.60|
|256|Both fixed|41.22|27.97|3.53|100.00|50.62|0.41|0.30|4.52|
|512|Birth|46.88|29.84|3.49|100.00|50.32|0.35|0.10|2.80|
|512|Interface|45.25|30.59|3.37|100.00|50.46|0.40|0.26|4.33|
|512|Both fixed|40.63|28.56|3.42|99.95|50.54|0.43|0.30|4.94|

|Contrast|Seeds|Mean reward Δ|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|128 Interface − Birth|32|-2.69|-11.88 to 6.41|15-17-0|
|128 Both fixed − Birth|32|0.31|-8.84 to 9.53|17-14-1|
|128 Both fixed − Interface|32|3.00|-7.03 to 12.69|17-14-1|
|256 Interface − Birth|32|1.38|-7.28 to 10.34|14-17-1|
|256 Both fixed − Birth|32|-5.72|-17.38 to 6.25|12-19-1|
|256 Both fixed − Interface|32|-7.09|-18.56 to 3.84|14-17-1|
|512 Interface − Birth|32|-1.63|-11.50 to 8.19|16-16-0|
|512 Both fixed − Birth|32|-6.25|-17.22 to 4.63|16-16-0|
|512 Both fixed − Interface|32|-4.63|-15.06 to 5.50|14-18-0|
|Birth 512 − 256|32|-0.06|-10.16 to 10.69|13-18-1|
|Interface 512 − 256|32|-3.06|-11.03 to 4.94|14-18-0|
|Both fixed 512 − 256|32|-0.59|-10.50 to 9.03|17-15-0|
|Interface change in 512 − 256 gap|32|-3.00|-15.72 to 8.97|14-17-1|
|Both fixed change in 512 − 256 gap|32|-0.53|-17.09 to 14.03|19-13-0|

|Contrast|Seeds|Mean pp|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|128 Interface − Birth stuck|32|0.23|0.14 to 0.32|25-6-1|
|128 Interface − Birth contact|32|2.43|1.27 to 3.70|24-8-0|
|128 Both fixed − Birth stuck|32|0.19|0.13 to 0.26|29-3-0|
|128 Both fixed − Birth contact|32|2.19|1.13 to 3.30|26-6-0|
|256 Interface − Birth stuck|32|0.18|0.05 to 0.31|23-9-0|
|256 Interface − Birth contact|32|1.48|0.44 to 2.51|21-11-0|
|256 Both fixed − Birth stuck|32|0.17|0.03 to 0.31|21-10-1|
|256 Both fixed − Birth contact|32|1.40|0.09 to 2.75|23-9-0|
|512 Interface − Birth stuck|32|0.17|0.05 to 0.29|21-10-1|
|512 Interface − Birth contact|32|1.54|0.59 to 2.52|22-10-0|
|512 Both fixed − Birth stuck|32|0.21|0.09 to 0.32|23-8-1|
|512 Both fixed − Birth contact|32|2.15|1.11 to 3.23|25-7-0|

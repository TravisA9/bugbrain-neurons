# Readiness controls · frozen v12

Each row averages 32 paired seeds. Training columns show first and last 64 presentations. Test uses 128 balanced presentations with learning disabled.

## 256 neurons

|Condition|Test %|Early %|Late %|Ties %|Strict error %|Active %|Firing %|Motor share %|
|---|---|---|---|---|---|---|---|---|
|Immediate|75.15|49.95|72.02|12.65|19.21|72.19|1.54|53.84|
|64 blanks|77.98|51.27|75.73|11.13|16.06|72.36|1.61|53.33|
|256 blanks|79.52|52.34|78.27|9.08|16.19|72.72|1.71|52.74|
|Warm|80.15|53.08|77.54|10.38|15.01|83.68|1.73|52.61|
|Plasticity off|77.64|49.95|72.80|11.74|16.92|72.31|1.57|53.50|
|Threshold reset|76.12|51.22|72.02|12.13|18.29|72.31|1.55|53.41|
|Threshold transfer|79.27|54.05|76.81|10.94|15.16|83.53|1.72|52.27|
|Clock only|74.34|49.95|69.68|12.89|19.31|72.19|1.54|53.33|
|No motor bias|80.18|53.42|77.10|8.72|15.72|83.61|1.73|52.72|

|Contrast|Seeds|Mean pp|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|Warm − Immediate|32|5.00|2.61 to 7.42|21-10-1|
|Warm − Plasticity off|32|2.51|0.32 to 4.69|22-10-0|
|Warm − Threshold reset|32|4.03|2.12 to 5.91|24-6-2|
|Threshold transfer − Immediate|32|4.13|1.61 to 6.69|20-12-0|
|Clock only − Immediate|32|-0.81|-2.86 to 1.29|14-17-1|
|Warm − No motor bias|32|-0.02|-2.12 to 2.22|11-20-1|
|64 blanks − Immediate|32|2.83|0.00 to 5.59|22-9-1|
|256 blanks − Immediate|32|4.37|1.88 to 6.71|22-8-2|
|Warm − 256 blanks|32|0.63|-1.46 to 2.73|17-13-2|
|Warm − Threshold transfer|32|0.88|-1.51 to 3.32|15-15-2|
|Threshold reset − Immediate|32|0.98|-1.64 to 3.59|17-15-0|
|Plasticity off − Immediate|32|2.49|-0.15 to 5.08|20-12-0|

Pre-cue observations after intervention. Thresholds are mean shifts from birth in mV. Motor columns count spikes over the whole lead-in.

|Condition|Ticks|Assoc|S1A|Interface|Motor|Changed weights|Rewires|Hidden spikes|Blank active %|L|R|
|---|---|---|---|---|---|---|---|---|---|---|---|
|Immediate|0|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|
|64 blanks|768|-0.07|-0.13|-1.12|-0.01|0.00|0.00|71.06|4.61|509.81|510.44|
|256 blanks|3072|-0.71|-1.26|-5.45|-0.01|0.00|0.00|1063.03|4.69|2015.97|2024.88|
|Warm|9216|-2.44|-4.33|-6.00|-0.10|0.00|0.00|5477.63|4.69|6008.03|6003.47|
|Plasticity off|9216|0.00|0.00|0.00|0.00|0.00|0.00|2054.25|4.69|6088.16|6087.81|
|Threshold reset|9216|0.00|0.00|0.00|0.00|0.00|0.00|5477.63|4.69|6008.03|6003.47|
|Threshold transfer|0|-2.44|-4.33|-6.00|-0.10|0.00|0.00|0.00|0.00|0.00|0.00|
|Clock only|9216|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|
|No motor bias|9216|-2.44|-4.33|-6.00|-3.50|0.00|0.00|2677.03|4.69|266.09|266.38|

## 512 neurons

|Condition|Test %|Early %|Late %|Ties %|Strict error %|Active %|Firing %|Motor share %|
|---|---|---|---|---|---|---|---|---|
|Immediate|75.71|50.39|71.34|12.45|18.29|69.68|1.18|52.56|
|64 blanks|77.78|50.88|74.37|10.64|16.70|69.71|1.20|52.45|
|256 blanks|80.13|53.71|76.76|9.47|15.11|70.01|1.25|52.45|
|Warm|82.32|52.69|78.08|10.03|13.01|76.75|1.28|52.73|
|Plasticity off|77.10|49.85|75.39|11.16|17.63|69.70|1.19|52.69|
|Threshold reset|77.88|49.37|73.44|10.79|16.89|69.70|1.19|52.49|
|Threshold transfer|83.23|52.78|78.22|9.42|12.38|75.94|1.29|52.25|
|Clock only|76.46|50.39|72.41|12.18|17.46|69.68|1.18|52.50|
|No motor bias|81.49|55.08|79.44|8.98|14.58|76.56|1.29|52.56|

|Contrast|Seeds|Mean pp|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|Warm − Immediate|32|6.62|4.25 to 9.11|28-4-0|
|Warm − Plasticity off|32|5.22|2.59 to 7.74|26-5-1|
|Warm − Threshold reset|32|4.44|2.29 to 6.45|24-6-2|
|Threshold transfer − Immediate|32|7.52|5.00 to 10.16|28-4-0|
|Clock only − Immediate|32|0.76|-1.86 to 3.44|13-15-4|
|Warm − No motor bias|32|0.83|-1.37 to 2.95|18-13-1|
|64 blanks − Immediate|32|2.08|-0.73 to 5.03|16-15-1|
|256 blanks − Immediate|32|4.42|2.27 to 6.69|23-7-2|
|Warm − 256 blanks|32|2.20|0.17 to 4.27|20-11-1|
|Warm − Threshold transfer|32|-0.90|-2.59 to 0.73|15-15-2|
|Threshold reset − Immediate|32|2.17|-1.05 to 5.64|18-14-0|
|Plasticity off − Immediate|32|1.39|-1.00 to 3.86|16-13-3|

Pre-cue observations after intervention. Thresholds are mean shifts from birth in mV. Motor columns count spikes over the whole lead-in.

|Condition|Ticks|Assoc|S1A|Interface|Motor|Changed weights|Rewires|Hidden spikes|Blank active %|L|R|
|---|---|---|---|---|---|---|---|---|---|---|---|
|Immediate|0|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|
|64 blanks|768|-0.07|-0.13|-1.12|-0.01|0.00|0.00|78.94|2.33|509.25|509.31|
|256 blanks|3072|-0.71|-1.26|-5.42|-0.01|0.00|0.00|1100.16|2.34|2029.41|2019.69|
|Warm|9216|-2.43|-4.33|-6.00|-0.08|0.00|0.00|5487.19|2.34|6021.34|6009.66|
|Plasticity off|9216|0.00|0.00|0.00|0.00|0.00|0.00|2060.16|2.34|6097.06|6091.81|
|Threshold reset|9216|0.00|0.00|0.00|0.00|0.00|0.00|5487.19|2.34|6021.34|6009.66|
|Threshold transfer|0|-2.43|-4.33|-6.00|-0.08|0.00|0.00|0.00|0.00|0.00|0.00|
|Clock only|9216|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|
|No motor bias|9216|-2.43|-4.33|-6.00|-3.50|0.00|0.00|2680.03|2.34|274.63|265.59|

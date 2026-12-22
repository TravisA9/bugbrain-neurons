# HexMotor forage · 16 paired seeds

|N|Arm|Score|H2|Food|Hazards|Wall %|Low movement %|Both %|Speed|Net thrust %|Firing %|Active %|Max share %|Entropy|
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
|128|Full|-27.90|-13.53|22.94|23.00|11.60|27.51|3.28|0.98|23.22|11.36|100.00|18.21|1.00|
|128|NoLearn|-0.94|-0.60|15.25|13.81|0.99|26.76|0.38|0.71|21.03|12.75|99.95|16.86|1.00|
|128|Shuffle|-39.32|-22.85|31.63|33.44|15.63|19.14|5.89|1.29|29.98|11.67|100.00|19.14|0.99|
|256|Full|-24.61|-12.40|25.69|21.31|12.08|23.91|4.10|1.03|25.85|9.73|100.00|18.47|1.00|
|256|NoLearn|-4.13|-2.82|12.06|13.50|1.12|27.71|0.36|0.70|20.80|11.26|99.88|16.84|1.00|
|256|Shuffle|-31.91|-14.74|29.88|28.81|13.74|20.16|3.46|1.14|27.03|9.97|100.00|18.31|1.00|
|512|Full|-34.05|-13.06|19.19|17.88|14.73|35.43|5.91|0.84|22.56|9.01|100.00|19.78|0.99|
|512|NoLearn|-1.53|-1.45|15.56|14.50|1.08|27.72|0.41|0.70|20.52|10.73|99.78|16.83|1.00|
|512|Shuffle|-33.55|-23.48|25.75|26.50|13.66|23.23|4.49|1.11|27.07|9.21|100.00|18.85|0.99|

|Contrast|Seeds|Mean Δ|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|128 Full − NoLearn|16|-26.96|-36.23 to -17.85|1-15-0|
|128 Full − Shuffle|16|11.42|0.12 to 23.14|11-5-0|
|256 Full − NoLearn|16|-20.48|-29.64 to -11.10|3-13-0|
|256 Full − Shuffle|16|7.30|-3.00 to 19.22|9-7-0|
|512 Full − NoLearn|16|-32.52|-45.62 to -20.35|2-14-0|
|512 Full − Shuffle|16|-0.50|-16.80 to 15.17|7-9-0|
|Full 512 − 128 score|16|-6.15|-17.32 to 4.91|7-9-0|
|Full 512 − 128 food|16|-3.75|-7.56 to 0.13|6-10-0|
|Full 512 − 128 hazard|16|-5.13|-9.13 to -0.88|4-12-0|
|Full 512 − 128 wall|16|3.13|-0.76 to 6.90|12-4-0|
|Full 512 − 128 stuck|16|7.92|0.71 to 15.60|11-5-0|
|Full 512 − 128 pinned|16|2.64|0.64 to 4.75|12-4-0|
|Full 512 − 128 speed|16|-0.13|-0.25 to -0.02|4-12-0|
|Full 512 − 128 resultant|16|-0.66|-3.39 to 1.93|8-8-0|
|Full 512 − 128 entropy|16|-0.01|-0.02 to -0.00|5-11-0|
|Full 512 − 128 concentration|16|1.57|0.31 to 3.00|12-4-0|
|Full 512 − 128 rate|16|-2.34|-2.68 to -2.04|0-16-0|
|Full 512 − 128 elig|16|-0.02|-0.10 to 0.03|7-9-0|
|Full 512 − 128 update|16|-0.01|-0.07 to 0.02|10-6-0|
|Full 512 − 256 score|16|-9.44|-24.09 to 5.74|7-9-0|
|Full 512 − 256 food|16|-6.50|-9.13 to -3.75|3-13-0|
|Full 512 − 256 hazard|16|-3.44|-6.50 to -0.19|5-11-0|
|Full 512 − 256 wall|16|2.66|-3.04 to 8.14|9-7-0|
|Full 512 − 256 stuck|16|11.52|4.78 to 19.14|15-1-0|
|Full 512 − 256 pinned|16|1.81|-0.41 to 4.15|10-6-0|
|Full 512 − 256 speed|16|-0.18|-0.33 to -0.05|3-13-0|
|Full 512 − 256 resultant|16|-3.30|-7.27 to 0.22|5-11-0|
|Full 512 − 256 entropy|16|-0.01|-0.02 to 0.00|7-9-0|
|Full 512 − 256 concentration|16|1.31|-0.38 to 3.30|10-6-0|
|Full 512 − 256 rate|16|-0.72|-0.98 to -0.47|2-14-0|
|Full 512 − 256 elig|16|0.01|-0.02 to 0.04|10-6-0|
|Full 512 − 256 update|16|0.00|-0.02 to 0.03|10-6-0|

## Per-motor event estimates

Each row shows the mean across valid lives and the range of valid sample counts per motor. A dash indicates no defined ratio.

|N|Arm|Metric|M1|M2|M3|M4|M5|M6|Valid n|
|---|---|---|---|---|---|---|---|---|---|
|128|Full|eligSNR|0.1679|0.1686|0.1768|0.1974|0.1684|0.1818|16–16|
|128|Full|updateSNR|0.1268|0.1385|0.1552|0.1320|0.1335|0.1435|16–16|
|128|Full|eligRMS|0.1287|0.1343|0.1287|0.1290|0.1378|0.1285|16–16|
|128|Full|updateRMS|0.3218|0.3221|0.3228|0.3197|0.3209|0.3207|16–16|
|128|NoLearn|eligSNR|0.1684|0.1696|0.1675|0.1856|0.1804|0.1668|16–16|
|128|NoLearn|updateSNR|—|—|—|—|—|—|0–0|
|128|NoLearn|eligRMS|0.1017|0.1009|0.1006|0.1031|0.09897|0.09115|16–16|
|128|NoLearn|updateRMS|0.000|0.000|0.000|0.000|0.000|0.000|16–16|
|128|Shuffle|eligSNR|0.3052|0.2476|0.1802|0.2762|0.1984|0.1593|16–16|
|128|Shuffle|updateSNR|0.1559|0.1594|0.1509|0.2210|0.1564|0.1276|16–16|
|128|Shuffle|eligRMS|0.1119|0.1086|0.1170|0.1118|0.1103|0.1199|16–16|
|128|Shuffle|updateRMS|0.3247|0.3238|0.3251|0.3244|0.3241|0.3246|16–16|
|256|Full|eligSNR|0.1485|0.1715|0.1205|0.1510|0.1527|0.1468|16–16|
|256|Full|updateSNR|0.1160|0.1230|0.1145|0.1176|0.1236|0.1358|16–16|
|256|Full|eligRMS|0.1342|0.1381|0.1363|0.1353|0.1350|0.1376|16–16|
|256|Full|updateRMS|0.1304|0.1309|0.1309|0.1308|0.1308|0.1311|16–16|
|256|NoLearn|eligSNR|0.2060|0.1635|0.1869|0.2068|0.2214|0.2088|16–16|
|256|NoLearn|updateSNR|—|—|—|—|—|—|0–0|
|256|NoLearn|eligRMS|0.1018|0.1017|0.1016|0.1030|0.1037|0.09386|16–16|
|256|NoLearn|updateRMS|0.000|0.000|0.000|0.000|0.000|0.000|16–16|
|256|Shuffle|eligSNR|0.1696|0.1358|0.1484|0.1474|0.1402|0.1456|16–16|
|256|Shuffle|updateSNR|0.1434|0.1139|0.1129|0.1192|0.1301|0.1383|16–16|
|256|Shuffle|eligRMS|0.1074|0.1067|0.1061|0.1079|0.1098|0.1055|16–16|
|256|Shuffle|updateRMS|0.1313|0.1315|0.1316|0.1315|0.1316|0.1317|16–16|
|512|Full|eligSNR|0.1793|0.1524|0.1524|0.1494|0.1467|0.1632|16–16|
|512|Full|updateSNR|0.1392|0.1168|0.1237|0.1324|0.1161|0.1202|16–16|
|512|Full|eligRMS|0.1440|0.1318|0.1330|0.1336|0.1387|0.1409|16–16|
|512|Full|updateRMS|0.06046|0.06071|0.06089|0.06076|0.06090|0.06094|16–16|
|512|NoLearn|eligSNR|0.1619|0.1587|0.1957|0.2100|0.1610|0.1569|16–16|
|512|NoLearn|updateSNR|—|—|—|—|—|—|0–0|
|512|NoLearn|eligRMS|0.1045|0.1036|0.09514|0.1040|0.1016|0.09890|16–16|
|512|NoLearn|updateRMS|0.000|0.000|0.000|0.000|0.000|0.000|16–16|
|512|Shuffle|eligSNR|0.1549|0.1608|0.1734|0.1863|0.1613|0.1691|16–16|
|512|Shuffle|updateSNR|0.1380|0.1210|0.1381|0.1478|0.1278|0.1416|16–16|
|512|Shuffle|eligRMS|0.09946|0.1026|0.1006|0.1046|0.1062|0.1039|16–16|
|512|Shuffle|updateRMS|0.06250|0.06234|0.06259|0.06250|0.06271|0.06256|16–16|

NaN events 0, clips 0.

## Reward components and time course

|N|Arm|Food less hazard|Wall cost|First four wall %|Last four wall %|First four low movement %|Last four low movement %|First four score|Last four score|
|---|---|---|---|---|---|---|---|---|
|128|Full|-0.06|27.84|12.29|10.91|27.14|27.89|-14.37|-13.53|
|128|NoLearn|1.44|2.38|1.02|0.97|26.68|26.84|-0.34|-0.60|
|128|Shuffle|-1.81|37.51|13.36|17.89|17.46|20.83|-16.47|-22.85|
|256|Full|4.38|28.98|12.83|11.32|23.83|24.00|-12.21|-12.40|
|256|NoLearn|-1.44|2.69|0.83|1.41|27.73|27.70|-1.31|-2.82|
|256|Shuffle|1.06|32.98|14.57|12.91|20.35|19.98|-17.17|-14.74|
|512|Full|1.31|35.36|18.69|10.78|32.67|38.19|-20.99|-13.06|
|512|NoLearn|1.06|2.59|1.00|1.16|27.59|27.86|-0.07|-1.45|
|512|Shuffle|-0.75|32.79|9.07|18.26|24.70|21.76|-10.07|-23.48|

|Contrast|Seeds|Mean Δ|95% interval|W-L-T|
|---|---:|---:|---:|---:|
|128 Full − NoLearn net|16|-1.50|-6.06 to 3.31|6-10-0|
|128 Full − NoLearn cost|16|25.46|18.55 to 32.53|15-1-0|
|128 Full − NoLearn wall|16|10.61|7.73 to 13.55|15-1-0|
|128 Full − NoLearn pinned|16|2.89|2.04 to 3.79|15-1-0|
|128 Full − NoLearn other|16|-2.14|-9.62 to 8.99|3-13-0|
|128 Full − NoLearn speed|16|0.27|0.12 to 0.38|14-2-0|
|128 Full − NoLearn resultant|16|2.19|-0.94 to 4.57|12-4-0|
|128 Full − NoLearn concentration|16|1.34|0.78 to 2.09|16-0-0|
|128 Full − NoLearn entropy|16|-0.00|-0.01 to -0.00|0-16-0|
|128 Full − Shuffle net|16|1.75|-2.88 to 6.31|9-6-1|
|128 Full − Shuffle cost|16|-9.67|-21.04 to 1.51|5-11-0|
|128 Full − Shuffle wall|16|-4.03|-8.77 to 0.63|5-11-0|
|128 Full − Shuffle pinned|16|-2.61|-5.63 to -0.04|5-10-1|
|128 Full − Shuffle other|16|10.98|2.32 to 23.84|12-4-0|
|128 Full − Shuffle speed|16|-0.31|-0.55 to -0.12|1-15-0|
|128 Full − Shuffle resultant|16|-6.76|-11.77 to -2.85|3-13-0|
|128 Full − Shuffle concentration|16|-0.93|-1.82 to -0.09|6-10-0|
|128 Full − Shuffle entropy|16|0.00|-0.00 to 0.01|10-6-0|
|128 Full wall late − early|16|-1.38|-5.43 to 2.69|7-8-1|
|256 Full − NoLearn net|16|5.81|1.38 to 10.38|12-4-0|
|256 Full − NoLearn cost|16|26.29|19.06 to 33.13|15-1-0|
|256 Full − NoLearn wall|16|10.95|7.94 to 13.80|15-1-0|
|256 Full − NoLearn pinned|16|3.74|2.55 to 4.98|15-1-0|
|256 Full − NoLearn other|16|-7.54|-11.11 to -3.91|1-15-0|
|256 Full − NoLearn speed|16|0.32|0.23 to 0.43|16-0-0|
|256 Full − NoLearn resultant|16|5.06|3.27 to 7.36|16-0-0|
|256 Full − NoLearn concentration|16|1.63|0.80 to 2.71|16-0-0|
|256 Full − NoLearn entropy|16|-0.00|-0.01 to -0.00|1-15-0|
|256 Full − Shuffle net|16|3.31|-1.44 to 8.19|10-6-0|
|256 Full − Shuffle cost|16|-3.99|-12.94 to 3.99|9-7-0|
|256 Full − Shuffle wall|16|-1.66|-5.39 to 1.66|9-7-0|
|256 Full − Shuffle pinned|16|0.64|-0.77 to 2.10|8-8-0|
|256 Full − Shuffle other|16|3.11|-1.51 to 7.83|11-5-0|
|256 Full − Shuffle speed|16|-0.11|-0.25 to 0.02|5-11-0|
|256 Full − Shuffle resultant|16|-1.17|-3.95 to 1.80|6-10-0|
|256 Full − Shuffle concentration|16|0.17|-0.62 to 1.14|6-10-0|
|256 Full − Shuffle entropy|16|-0.00|-0.00 to 0.00|8-8-0|
|256 Full wall late − early|16|-1.51|-7.51 to 4.54|8-8-0|
|512 Full − NoLearn net|16|0.25|-3.75 to 4.31|7-7-2|
|512 Full − NoLearn cost|16|32.77|21.76 to 44.24|15-1-0|
|512 Full − NoLearn wall|16|13.65|9.07 to 18.43|15-1-0|
|512 Full − NoLearn pinned|16|5.50|3.25 to 7.98|15-1-0|
|512 Full − NoLearn other|16|2.21|-5.07 to 11.23|6-10-0|
|512 Full − NoLearn speed|16|0.14|0.02 to 0.25|12-4-0|
|512 Full − NoLearn resultant|16|2.04|-1.13 to 4.71|12-4-0|
|512 Full − NoLearn concentration|16|2.95|1.63 to 4.71|16-0-0|
|512 Full − NoLearn entropy|16|-0.01|-0.02 to -0.00|0-16-0|
|512 Full − Shuffle net|16|2.06|-1.88 to 5.81|10-6-0|
|512 Full − Shuffle cost|16|2.57|-13.36 to 18.36|8-8-0|
|512 Full − Shuffle wall|16|1.07|-5.57 to 7.65|8-8-0|
|512 Full − Shuffle pinned|16|1.42|-1.60 to 4.50|9-7-0|
|512 Full − Shuffle other|16|10.78|0.53 to 22.09|12-4-0|
|512 Full − Shuffle speed|16|-0.27|-0.54 to -0.05|4-12-0|
|512 Full − Shuffle resultant|16|-4.51|-9.84 to 0.27|6-10-0|
|512 Full − Shuffle concentration|16|0.93|-0.10 to 2.52|11-5-0|
|512 Full − Shuffle entropy|16|-0.00|-0.01 to 0.00|10-6-0|
|512 Full wall late − early|16|-7.91|-15.04 to -1.19|3-13-0|
|Full 512 − 256 low movement without current wall contact|16|9.71|1.98 to 18.58|11-5-0|

Net = food minus hazards. Cost = 0.02 × wall ticks (positive amount subtracted from net). Other = low displacement without current wall contact. Decomposition uses observed trajectories, so removing costs arithmetically cannot predict retrained behavior.

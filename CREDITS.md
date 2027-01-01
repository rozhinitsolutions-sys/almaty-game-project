# Источники

Город, машины, деревья, балконы, вывески, звуки и музыка созданы кодом этого проекта. Вывески и номера машин вымышлены.
Чужие ассеты перечислены ниже: все они разрешают свободное использование.

## Ассеты

| Что | Источник | Лицензия |
|---|---|---|
| Тела людей, скелет, кожа, глаза, брови, волосы и одежда | MakeHuman (Data Collection AB, Joel Palmius, Jonas Hauquier), http://www.makehumancommunity.org | CC0 1.0 |
| Рубашка и джинсы героя, ресницы, карие глаза, формы лица | Наборы MakeHuman из пакета `ara3d-data` 1.4.0 (npm) | CC0 1.0 |
| Часть одежды и причёсок | Наборы сообщества MakeHuman: Margaret Toigo, Elvaerwyn, culturalibre, RehmanPolanski, aethelraed, mindfront, wdg | CC0 1.0 |
| Спорткар | Car Concept, художник Eric Chadwick, © Darmstadt Graphics Group GmbH, https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept | CC BY 4.0 |
| Кора деревьев | Poly Haven и TextureCan, взяты из пакета ez-tree | CC0 1.0 |
| Асфальт, плитка, бетон, кирпич, облицовка | Poly Haven: Asphalt 04 (Jenelle van Heerden, Sergej Majboroda), Brick Pavement 03 и Stone Tile Wall (Charlotte Baglioni), Concrete Wall 007 (Dario Barresi, Rico Cilliers, Charlotte Baglioni), Brick Wall 13 (Rob Tuytel) | CC0 1.0 |
| Штукатурка, трава, земля | ambientCG (Painted Plaster 017, Grass 004, Ground 037) | CC0 1.0 |

Изменено: спорткар сужен, упрощён и перекрашен, эмблемы и текстуры убраны; люди собраны из частей, перекрашены и упрощены, текстуры уменьшены и сведены в общие листы. Файлы MakeHuman получены через npm-пакет `ara3d-data`, записи движений из него не используются.

## Данные карты

| Что | Источник | Лицензия |
|---|---|---|
| Дороги, дорожки, дома, деревья, вода, предметы улицы | © OpenStreetMap contributors, выпуск Overture Maps 2026-12-16.0 | ODbL 1.0 |
| Контуры домов, которых нет в OSM | Microsoft ML Buildings, через Overture Maps Foundation | ODbL 1.0 |
| Рельеф | Copernicus DEM GLO-30: © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved | свободное использование с указанием источника |

Файлы `public/data` получены из этих данных и как производная база распространяются на условиях ODbL.
Изменено: рельеф сглажен, дома подрезаны дорогами, деревья сдвинуты с дорог. За пределами подробной карты дома упрощены до коробок. Ширина улиц, часть высот домов, большинство арыков, фонари и часть деревьев добавлены расчётом. Самолёт «Беркут-2», его номер и раскраска вымышлены.

Число полос у главных улиц: © OpenStreetMap contributors, полный набор данных (planet) от 24 декабря 2026 года, ODbL 1.0.

## Библиотеки

| Что | Лицензия |
|---|---|
| Three.js | MIT |
| ez-tree, Daniel Greenheck (только фотографии коры) | MIT |
| meshoptimizer, sharp (только сборка моделей и текстур) | MIT, Apache-2.0 |
| Rapier (Dimforge) | Apache-2.0 |
| earcut | ISC |
| clipper-lib (только сборка карты) | BSL-1.0 |
| hyparquet, hyparquet-compressors, geotiff (только сборка карты) | MIT |

## Музыка

Мелодии, аранжировки и сведение сделаны для этой игры кодом `tools/build-music.py`. Живые инструменты в записях: библиотека FluidR3 GM, © 2000–2002, 2008 Frank Wen, лицензия MIT. Сами файлы библиотеки в игру не входят.

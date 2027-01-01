"""Prepara i due file compatti che Argus Origin porta con se' (le altre fonti si leggono in linea).
  falda.bin  profondita' della falda: media e scarto di 4 modelli mondiali, ln(1+m) a passi di 1/16 e 1/3, 5' (Reinecke 2023, CC BY 4.0, zenodo.org/records/7538161)
  terre.json grandi contratti su terreni: Land Matrix (CC BY 4.0), solo quelli in essere o in trattativa con una posizione utile
             in coda, maglia di 3' a 1 bit: paesi con una mappa utile delle terre comunitarie (LandMark); altrove «nessun diritto» vuol dire «nessun dato»
Uso: python3 prepara.py MeanWaterTabelDepth_meter-from-land-surface.tif WaterTableDepthUncertainty_meter.tif deals.json paesi.geojson ../../public/origin
  paesi.geojson = https://gisco-services.ec.europa.eu/distribution/v2/countries/geojson/CNTR_RG_20M_2024_4326.geojson
  deals.json = https://landmatrix.org/api/deals/?format=json"""
import json, sys, zlib
import numpy as np, rasterio
from rasterio.features import rasterize
med, sca, deals, paesi, out = sys.argv[1:]
# paesi con almeno 10 terre riconosciute, o con la stima estesa a tutto il paese, nelle mappe LandMark di giugno 2026
COP = set('ARG AUS BFA BGD BLZ BOL BRA BWA CAF CAN CHL CHN CMR COD COG COL CRI DJI DZA ECU EGY ERI ESH ESP ETH FIN GAB GBR GNQ GRL GTM GUF GUY HND IND IRL JAM KEN KHM LBR LBY MAR MEX MLI MNG MOZ MRT NAM NER NIC NOR NPL NZL PAN PER PHL PNG PRY RUS SDN SLV SOM SSD SUR SWE TCD TUN TWN TZA USA VEN ZAF ZMB ZWE'.split())
d = rasterio.open(med); M = d.read(1); S = rasterio.open(sca).read(1); ok = (M > -1e30) & np.isfinite(M)
q = lambda a, k: np.where(ok, np.clip(np.round(np.log1p(np.clip(np.where(ok, a, 0), 0, None)) * k), 0, 254), 255).astype(np.uint8)
F = [(f['geometry'], 1) for f in json.load(open(paesi))['features'] if f['properties']['ISO3_CODE'] in COP]
cop = rasterize(F, out_shape=(3600, 7200), transform=rasterio.Affine(0.05, 0, -180, 0, -0.05, 90), dtype='uint8')
raw = q(M, 16).tobytes() + q(S, 3).tobytes() + np.packbits(cop).tobytes()
z = zlib.compress(raw, 9); open(out + '/falda.bin', 'wb').write(z)
print('falda', M.shape, d.transform, len(z))
STATO = {'CONTRACT_SIGNED': 1, 'CHANGE_OF_OWNERSHIP': 1, 'ORAL_AGREEMENT': 1, 'UNDER_NEGOTIATION': 0, 'MEMORANDUM_OF_UNDERSTANDING': 0}
ACC = {'EXACT_LOCATION': 1, 'COORDINATES': 1, 'APPROXIMATE_LOCATION': 0}
def uso(i):
    i = set(i or [])
    if i & {'FOOD_CROPS', 'NON_FOOD_AGRICULTURE', 'BIOFUELS', 'AGRICULTURE_UNSPECIFIED', 'FODDER'}: return 0
    if 'LIVESTOCK' in i: return 1
    if i & {'FOREST_LOGGING', 'TIMBER_PLANTATION', 'FORESTRY_UNSPECIFIED', 'CARBON'}: return 2
    if i & {'MINING', 'OIL_GAS_EXTRACTION'}: return 3
    if i & {'WIND_FARM', 'SOLAR_PARK', 'RENEWABLE_ENERGY'}: return 4
    return 5
R = []
for x in json.load(open(deals)):
    v = x['selected_version']; s = STATO.get(v['current_negotiation_status'])
    if s is None or v['current_implementation_status'] == 'PROJECT_ABANDONED' or not v['deal_size']: continue
    L = [l for l in v['locations'] if l.get('point') and l['level_of_accuracy'] in ACC]; visti = set()
    for l in L:
        lo, la = l['point']['coordinates']; k = (round(la, 3), round(lo, 3))
        if k in visti: continue
        visti.add(k); R.append([x['id'], k[0], k[1], round(v['deal_size'] / len(L)), v['initiation_year'] or 0, s, ACC[l['level_of_accuracy']], uso(v['current_intention_of_investment'])])
json.dump(R, open(out + '/terre.json', 'w'), separators=(',', ':')); print('terre', len(R))

// Cities, areas and hospitals with approximate coordinates (lat, lng).
// Coordinates are approximate, hand-entered for the demo and good to about 1 km.
// Production version: load from GeoNames (CC BY 4.0) and the OSM Healthsites dataset.

export const CITIES = {
  islamabad: { name: 'Islamabad', aliases: ['isb', 'islamabad', 'isl'] },
  rawalpindi: { name: 'Rawalpindi', aliases: ['rwp', 'pindi', 'rawalpindi'] },
  lahore: { name: 'Lahore', aliases: ['lhr', 'lahore'] },
  karachi: { name: 'Karachi', aliases: ['khi', 'karachi'] },
  peshawar: { name: 'Peshawar', aliases: ['psh', 'peshawar', 'pesh'] },
};

export const AREAS = {
  islamabad: [
    ['G-6', 33.713, 73.087], ['G-7', 33.704, 73.072], ['G-8', 33.695, 73.050], ['G-9', 33.687, 73.030],
    ['G-10', 33.676, 73.013], ['G-11', 33.668, 72.995], ['G-13', 33.651, 72.965], ['F-6', 33.728, 73.075],
    ['F-7', 33.720, 73.055], ['F-8', 33.711, 73.038], ['F-10', 33.695, 73.015], ['F-11', 33.684, 72.990],
    ['E-11', 33.700, 72.977], ['I-8', 33.668, 73.075], ['I-10', 33.648, 73.040], ['H-8', 33.678, 73.068],
    ['Blue Area', 33.712, 73.065], ['Bahria Town', 33.522, 73.100], ['DHA', 33.535, 73.150],
  ],
  rawalpindi: [
    ['Saddar', 33.597, 73.050], ['Satellite Town', 33.630, 73.070], ['Chaklala', 33.590, 73.090],
    ['Westridge', 33.610, 73.020], ['Raja Bazar', 33.623, 73.063], ['Adiala Road', 33.565, 73.030],
  ],
  lahore: [
    ['Gulberg', 31.518, 74.348], ['Model Town', 31.483, 74.324], ['Johar Town', 31.469, 74.273],
    ['DHA', 31.473, 74.388], ['Iqbal Town', 31.508, 74.286], ['Shadman', 31.540, 74.330],
    ['Anarkali', 31.565, 74.310], ['Wapda Town', 31.437, 74.265],
  ],
  karachi: [
    ['Gulshan-e-Iqbal', 24.920, 67.090], ['Clifton', 24.813, 67.031], ['Saddar', 24.856, 67.028],
    ['North Nazimabad', 24.942, 67.042], ['Korangi', 24.830, 67.130], ['PECHS', 24.866, 67.060],
    ['Malir', 24.894, 67.207], ['Nazimabad', 24.912, 67.030],
  ],
  peshawar: [
    ['Hayatabad', 33.990, 71.440], ['University Town', 34.005, 71.490], ['Saddar', 34.000, 71.540],
    ['Gulbahar', 34.020, 71.570], ['Ring Road', 33.975, 71.520],
  ],
};

// [name, aliases, lat, lng]
export const HOSPITALS = {
  islamabad: [
    ['PIMS Hospital', ['pims', 'pakistan institute of medical sciences', 'pims hospital'], 33.705, 73.049],
    ['Federal Govt Polyclinic', ['poly clinic', 'polyclinic', 'fgpc', 'federal government polyclinic'], 33.7195, 73.081],
    ['Shifa International Hospital', ['shifa', 'shifa international'], 33.678, 73.072],
    ['Kulsum International Hospital', ['kulsum', 'kulsum international'], 33.712, 73.069],
    ['Sundas Foundation Islamabad', ['sundas', 'sundas foundation'], 33.690, 73.040],
  ],
  rawalpindi: [
    ['Holy Family Hospital', ['holy family', 'hfh'], 33.641, 73.070],
    ['Benazir Bhutto Hospital', ['benazir bhutto', 'bbh', 'general hospital'], 33.614, 73.064],
    ['District Headquarters Hospital Rawalpindi', ['dhq', 'dhq rawalpindi'], 33.597, 73.052],
  ],
  lahore: [
    ['Mayo Hospital', ['mayo'], 31.576, 74.313],
    ['Services Hospital', ['services'], 31.541, 74.335],
    ['Jinnah Hospital', ['jinnah'], 31.483, 74.297],
    ['Sundas Foundation Lahore', ['sundas', 'sundas foundation'], 31.513, 74.342],
    ['Fatimid Foundation Lahore', ['fatimid', 'fatimid foundation'], 31.530, 74.325],
  ],
  karachi: [
    ['Civil Hospital Karachi', ['civil', 'civil hospital', 'chk'], 24.859, 67.010],
    ['Jinnah Postgraduate Medical Centre', ['jpmc', 'jinnah'], 24.851, 67.044],
    ['Aga Khan University Hospital', ['aga khan', 'akuh', 'aku'], 24.892, 67.075],
    ['Fatimid Foundation Karachi', ['fatimid', 'fatimid foundation'], 24.868, 67.023],
  ],
  peshawar: [
    ['Lady Reading Hospital', ['lrh', 'lady reading'], 34.010, 71.580],
    ['Hayatabad Medical Complex', ['hmc', 'hayatabad medical'], 33.986, 71.437],
    ['Hamza Foundation Peshawar', ['hamza', 'hamza foundation'], 34.000, 71.550],
  ],
};

export function distanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * ============================================================================
 * LOCATION MANAGEMENT LOAD TEST
 * ============================================================================
 */

import { check, sleep } from 'k6';
import { DEFAULT_THRESHOLDS } from '../config/endpoints.js';
import {
  createTravelPlan,
  getTravelPlan,
  addLocation,
  updateLocation,
  deleteLocation,
  deleteTravelPlan,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateLocationWithDates,
} from '../utils/data-generator.js';

export const options = {
  stages: [
    { duration: '2m', target: 30 },  // Ramp-up до 30 користувачів
    { duration: '8m', target: 30 },  // Стабільне навантаження
    { duration: '2m', target: 0 },   // Ramp-down
  ],

  thresholds: {
    ...DEFAULT_THRESHOLDS,
    'http_req_duration{type:write}': ['p(95)<1200'],
    'http_req_duration{type:read}': ['p(95)<600'],
    'checks': ['rate>0.95'],
  },

  userAgent: 'K6-LocationManagement-LoadTest/1.0',
};

export default function () {
  // 1. Створення власного плану для ітерації (version = 1)
  const planData = generateTravelPlan();
  const plan = createTravelPlan(planData);
  if (!plan) return;

  const planId = plan.id;
  thinkTime(0.5, 1);

  // 2. Додавання першої локації (parent_version = 1 -> plan version стає 2)
  const location1Data = {
    name: 'Eiffel Tower',
    address: 'Champ de Mars, 5 Avenue Anatole France, 75007 Paris',
    latitude: 48.8584,
    longitude: 2.2945,
    budget: 25.00,
    notes: 'Visit in the morning for fewer crowds',
    parent_version: 1,
  };

  const location1 = addLocation(planId, location1Data);
  if (!location1 || location1.conflict) {
    deleteTravelPlan(planId);
    return;
  }

  check(location1, {
    'location1 has visit_order 1': (loc) => loc.visit_order === 1,
    'location1 linked to plan': (loc) => loc.travel_plan_id === planId,
  });

  thinkTime(0.5, 1.5);

  // 3. Додавання другої локації (parent_version = 2 -> plan version стає 3)
  const location2Data = generateLocationWithDates(31, 2);
  location2Data.name = 'Louvre Museum';

  const location2 = addLocation(planId, location2Data);
  if (!location2 || location2.conflict) {
    deleteTravelPlan(planId);
    return;
  }

  check(location2, {
    'location2 has visit_order 2': (loc) => loc.visit_order === 2,
  });

  thinkTime(0.5, 1.5);

  // 4. Додавання третьої локації (parent_version = 3 -> plan version стає 4)
  const location3Data = {
    name: 'Arc de Triomphe',
    budget: 12.00,
    parent_version: 3,
  };

  const location3 = addLocation(planId, location3Data);
  if (!location3 || location3.conflict) {
    deleteTravelPlan(planId);
    return;
  }

  check(location3, {
    'location3 has visit_order 3': (loc) => loc.visit_order === 3,
  });

  thinkTime(1, 2);

  // 5. Перевірка плану з усіма локаціями
  const planWithLocations = getTravelPlan(planId);
  if (!planWithLocations) {
    deleteTravelPlan(planId);
    return;
  }

  check(planWithLocations, {
    'plan has 3 locations': (p) => p.locations && p.locations.length === 3,
    'locations ordered correctly': (p) => {
      if (!p.locations || p.locations.length !== 3) return false;
      return (
        p.locations[0].visit_order === 1 &&
        p.locations[1].visit_order === 2 &&
        p.locations[2].visit_order === 3
      );
    },
  });

  thinkTime(1, 2);

  // 6. Оновлення локації (parent_version = 4 -> plan version стає 5)
  const updatedLocation = updateLocation(location1.id, {
    name: 'Eiffel Tower (Night Visit)',
    budget: 30.00,
    notes: 'Amazing night illumination',
    parent_version: 4,
  });

  if (updatedLocation && !updatedLocation.conflict) {
    check(updatedLocation, {
      'location name updated': (loc) => loc.name === 'Eiffel Tower (Night Visit)',
      'location budget updated': (loc) => Number(loc.budget) === 30.00,
      'location notes updated': (loc) => loc.notes === 'Amazing night illumination',
    });
  }

  thinkTime(1, 1.5);

  // 7. Видалення другої локації (?parent_version=5 -> plan version стає 6)
  deleteLocation(location2.id, 5);
  thinkTime(0.5, 1);

  // 8. Перевірка після видалення
  const planAfterDelete = getTravelPlan(planId);
  if (planAfterDelete) {
    check(planAfterDelete, {
      'plan has 2 locations after delete': (p) => p.locations && p.locations.length === 2,
    });
  }

  thinkTime(0.5, 1);

  // 9. Cleanup: каскадне видалення плану (?version=6)
  deleteTravelPlan(planId, 6);

  sleep(1);
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Location Management Load Test (30 VUs, 12m)');
  console.log('='.repeat(80));
}

export function teardown() {
  console.log('='.repeat(80));
  console.log('Location Management Load Test completed');
  console.log('='.repeat(80));
}
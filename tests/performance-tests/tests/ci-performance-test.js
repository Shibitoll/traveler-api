/**
 * ============================================================================
 * CI/CD SMOKE PERFORMANCE TEST (GitHub Actions)
 * ============================================================================
 */

import { sleep } from 'k6';
import http from 'k6/http';
import { DEFAULT_THRESHOLDS, ENDPOINTS } from '../config/endpoints.js';
import {
  createTravelPlan,
  getTravelPlan,
  updateTravelPlan,
  addLocation,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateTravelPlanUpdate,
  generateLocation,
} from '../utils/data-generator.js';

export const options = {
  stages: [
    { duration: '10s', target: 5 },
    { duration: '40s', target: 10 },
    { duration: '20s', target: 0 },
  ],

  thresholds: {
    ...DEFAULT_THRESHOLDS,
    'http_req_duration{type:write}': ['p(95)<1200'],
    'http_req_duration{type:read}': ['p(95)<600'],
    'http_req_failed': ['rate<0.05'],
    'checks': ['rate>0.95'],
  },

  noConnectionReuse: false,
  userAgent: 'K6-CI-SmokeTest/1.0',
};

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting CI/CD Smoke Performance Test');
  console.log('='.repeat(80));

  const createdPlans = [];

  for (let i = 0; i < 15; i++) {
    const plan = generateTravelPlan();
    const created = createTravelPlan(plan);

    if (created && created.id) {
      createdPlans.push(created.id);

      const locationsCount = Math.floor(Math.random() * 2) + 1;
      let currentParentVersion = 1;

      for (let j = 0; j < locationsCount; j++) {
        const locationData = generateLocation(currentParentVersion);
        const added = addLocation(created.id, locationData);
        if (added && !added.conflict) {
          currentParentVersion++;
        }
      }
    }
  }

  console.log(`Setup completed. Total plans created: ${createdPlans.length}`);
  return { initialCount: createdPlans.length };
}

export default function () {
  const listResponse = http.get(ENDPOINTS.TRAVEL_PLANS, {
    tags: { type: 'read' },
    responseCallback: http.expectedStatuses(200),
  });

  if (listResponse.status !== 200) {
    sleep(0.5);
    return;
  }

  const plans = JSON.parse(listResponse.body);

  if (!plans || plans.length === 0) {
    createTravelPlan(generateTravelPlan());
    sleep(0.5);
    return;
  }

  const randomIndex = Math.floor(Math.random() * plans.length);
  const selectedPlanId = plans[randomIndex].id;

  sleep(0.1);

  const planDetails = getTravelPlan(selectedPlanId);
  if (!planDetails || !planDetails.version) {
    sleep(0.2);
    return;
  }

  sleep(0.1);

  const actionChance = Math.random();

  if (actionChance < 0.20) {
    createTravelPlan(generateTravelPlan());
  } else if (actionChance < 0.60) {
    const updateData = generateTravelPlanUpdate(planDetails.version);
    updateTravelPlan(selectedPlanId, updateData);
  } else {
    const newLocation = generateLocation(planDetails.version);
    addLocation(selectedPlanId, newLocation);
  }

  sleep(0.5);
}

export function teardown() {
  console.log('='.repeat(80));
  console.log('CI Smoke Performance Test completed successfully');
  console.log('='.repeat(80));
}
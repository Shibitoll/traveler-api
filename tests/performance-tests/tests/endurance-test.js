/**
 * ============================================================================
 * REALISTIC USER JOURNEY ENDURANCE TEST (SOAK TEST - 30 MINUTES)
 * ============================================================================
 */

import { sleep, check } from 'k6';
import http from 'k6/http';
import { DEFAULT_THRESHOLDS, ENDPOINTS } from '../config/endpoints.js';
import {
  createTravelPlan,
  getTravelPlan,
  deleteTravelPlan,
  addLocation,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateTravelPlanUpdate,
  generateLocation,
} from '../utils/data-generator.js';

const requestParams = {
  headers: { 'Content-Type': 'application/json' },
  tags: { type: 'write' },
  responseCallback: http.expectedStatuses(200, 201, 204, 404, 409),
};

export const options = {
  stages: [
    { duration: '5m', target: 100 },  // 1. Плавне наростання
    { duration: '30m', target: 100 }, // 2. Тривале стабільне навантаження (30 хв)
    { duration: '5m', target: 0 },    // 3. Плавне зниження
  ],

  thresholds: {
    ...DEFAULT_THRESHOLDS,
    'http_req_failed': ['rate<0.01'],
    'checks': ['rate>0.95'],
    'http_req_duration{type:write}': ['p(95)<1000', 'p(99)<2000'],
    'http_req_duration{type:read}': ['p(95)<500', 'p(99)<1000'],
  },

  noConnectionReuse: false,
  userAgent: 'K6-EnduranceTest/1.0',
};

function updateTravelPlanWithRetry(planId, initialVersion, maxRetries = 25, maxDurationMs = 5000) {
  let currentVersion = initialVersion;
  const url = ENDPOINTS.TRAVEL_PLAN_BY_ID(planId);
  const deadline = Date.now() + maxDurationMs;
  let lastRes = null;

  for (let attempt = 0; attempt < maxRetries && Date.now() < deadline; attempt++) {
    const updateData = generateTravelPlanUpdate(currentVersion);
    lastRes = http.put(url, JSON.stringify(updateData), requestParams);

    if (lastRes.status === 409) {
      if (attempt === maxRetries - 1 || Date.now() >= deadline) break;

      const freshPlanRes = http.get(url, {
        tags: { type: 'read' },
        responseCallback: http.expectedStatuses(200, 404),
      });

      if (freshPlanRes.status === 404) return;

      try {
        const freshPlan = JSON.parse(freshPlanRes.body);
        if (freshPlan && freshPlan.version) {
          currentVersion = freshPlan.version;
        }
      } catch (e) {}

      const backoff = Math.min(0.03 * Math.pow(1.3, attempt), 0.3);
      const jitter = Math.random() * 0.03;
      sleep(backoff + jitter);
      continue;
    }

    break;
  }

  if (lastRes) {
    check(lastRes, {
      'plan updated or handled gracefully': (r) => r.status === 200 || r.status === 204 || r.status === 404,
    });
  }
}

function addLocationWithRetry(planId, initialParentVersion, maxRetries = 25, maxDurationMs = 5000) {
  let currentParentVersion = initialParentVersion;
  const url = ENDPOINTS.LOCATIONS_FOR_PLAN(planId);
  const deadline = Date.now() + maxDurationMs;
  let lastRes = null;

  for (let attempt = 0; attempt < maxRetries && Date.now() < deadline; attempt++) {
    const newLocation = generateLocation(currentParentVersion);
    lastRes = http.post(url, JSON.stringify(newLocation), requestParams);

    if (lastRes.status === 409) {
      if (attempt === maxRetries - 1 || Date.now() >= deadline) break;

      const planUrl = ENDPOINTS.TRAVEL_PLAN_BY_ID(planId);
      const freshPlanRes = http.get(planUrl, {
        tags: { type: 'read' },
        responseCallback: http.expectedStatuses(200, 404),
      });

      if (freshPlanRes.status === 404) return;

      try {
        const freshPlan = JSON.parse(freshPlanRes.body);
        if (freshPlan && freshPlan.version) {
          currentParentVersion = freshPlan.version;
        }
      } catch (e) {}

      const backoff = Math.min(0.03 * Math.pow(1.3, attempt), 0.3);
      const jitter = Math.random() * 0.03;
      sleep(backoff + jitter);
      continue;
    }

    break;
  }

  if (lastRes) {
    check(lastRes, {
      'location added or handled gracefully': (r) => r.status === 201 || r.status === 200 || r.status === 404,
    });
  }
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Realistic User Journey Endurance Test (Soak Test)');
  console.log('Stages: 100 VUs (5m) -> STEADY 100 VUs (30m) -> Recovery 0 VUs (5m)');
  console.log('='.repeat(80));

  const createdPlans = [];

  for (let i = 0; i < 200; i++) {
    const plan = generateTravelPlan();
    const created = createTravelPlan(plan);

    if (created && created.id) {
      createdPlans.push(created.id);

      const locationsCount = Math.floor(Math.random() * 3) + 1;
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

  console.log(`Setup завершено. Успішно створено планів: ${createdPlans.length}`);
  return { initialCount: createdPlans.length };
}

export default function () {
  const listResponse = http.get(ENDPOINTS.TRAVEL_PLANS, {
    tags: { type: 'read' },
    responseCallback: http.expectedStatuses(200),
  });

  if (listResponse.status !== 200) {
    sleep(1);
    return;
  }

  const plans = JSON.parse(listResponse.body);

  if (!plans || plans.length === 0) {
    const fallbackPlan = generateTravelPlan();
    createTravelPlan(fallbackPlan);
    thinkTime(1, 2);
    return;
  }

  const randomIndex = Math.floor(Math.random() * plans.length);
  const selectedPlanId = plans[randomIndex].id;

  thinkTime(1, 3);

  const planDetails = getTravelPlan(selectedPlanId);
  if (!planDetails || !planDetails.version) {
    sleep(1);
    return;
  }

  thinkTime(1, 2);

  const actionChance = Math.random();

  if (actionChance < 0.05) {
    deleteTravelPlan(selectedPlanId, planDetails.version);
  } else if (actionChance < 0.90) {
    if (Math.random() > 0.5) {
      updateTravelPlanWithRetry(selectedPlanId, planDetails.version);
    } else {
      addLocationWithRetry(selectedPlanId, planDetails.version);
    }
  }

  sleep(Math.random() * 2 + 1);
}

export function teardown() {
  console.log('='.repeat(80));
  console.log('Endurance Test completed');
  console.log('='.repeat(80));
}
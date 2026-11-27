/**
 * API Client
 * Допоміжні функції для роботи з Java Spring Boot Traveler API
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';
import { ENDPOINTS, DEFAULT_HEADERS } from '../config/endpoints.js';

// Кастомні метрики
export const errorRate = new Rate('api_errors');
export const conflictRate = new Rate('optimistic_lock_conflicts');

/**
 * Виконує HTTP запит з перевірками та метриками
 */
function makeRequest(method, url, body = null, expectedStatuses = [200], operationType = 'read') {
  const statuses = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];

  const params = {
    headers: DEFAULT_HEADERS,
    tags: {
      type: operationType,
      endpoint: url.replace(/\/[0-9a-f-]{36}/g, '/:id'),
    },
    responseCallback: http.expectedStatuses(...statuses),
  };

  let response;
  if (body) {
    response = http.request(method, url, JSON.stringify(body), params);
  } else {
    response = http.request(method, url, null, params);
  }

  const statusCheck = check(response, {
    [`status is one of [${statuses.join(',')}]`]: (r) => statuses.includes(r.status),
  });

  if (!statusCheck) {
    errorRate.add(1);
  } else {
    errorRate.add(0);
  }

  if (response.status === 409) {
    conflictRate.add(1);
  }

  return response;
}

/**
 * Створює новий travel plan
 */
export function createTravelPlan(planData) {
  const response = makeRequest(
    'POST',
    ENDPOINTS.TRAVEL_PLANS,
    planData,
    201,
    'write'
  );

  const success = check(response, {
    'plan created successfully': (r) => r.status === 201,
    'plan has valid UUID': (r) => {
      if (r.status !== 201) return false;
      try {
        const body = JSON.parse(r.body);
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id);
      } catch (e) {
        return false;
      }
    },
    'plan has version 1': (r) => {
      if (r.status !== 201) return false;
      try {
        const body = JSON.parse(r.body);
        return body.version === 1;
      } catch (e) {
        return false;
      }
    },
  });

  if (response.status !== 201 || !success) {
    console.error(`❌ POST /api/travel-plans failed (${response.status}): ${response.body}`);
    return null;
  }

  try {
    return JSON.parse(response.body);
  } catch (e) {
    return null;
  }
}

/**
 * Отримує travel plan за ID
 */
export function getTravelPlan(planId) {
  const response = makeRequest(
    'GET',
    ENDPOINTS.TRAVEL_PLAN_BY_ID(planId),
    null,
    [200, 404],
    'read'
  );

  if (response.status === 404) {
    return null;
  }

  const checksPassed = check(response, {
    'plan retrieved successfully': (r) => r.status === 200,
    'plan has locations array': (r) => {
      if (r.status !== 200) return false;
      try {
        const body = JSON.parse(r.body);
        return Array.isArray(body.locations);
      } catch (e) {
        return false;
      }
    },
  });

  if (response.status !== 200 || !checksPassed) {
    return null;
  }

  try {
    return JSON.parse(response.body);
  } catch (e) {
    return null;
  }
}

/**
 * Перевіряє чи план видалений (очікує 404)
 */
export function verifyPlanDeleted(planId) {
  const response = makeRequest(
    'GET',
    ENDPOINTS.TRAVEL_PLAN_BY_ID(planId),
    null,
    404,
    'read'
  );

  return check(response, {
    'plan is deleted (404)': (r) => r.status === 404,
  });
}

/**
 * Оновлює travel plan з перевіркою версії
 */
export function updateTravelPlan(planId, updateData) {
  const response = makeRequest(
    'PUT',
    ENDPOINTS.TRAVEL_PLAN_BY_ID(planId),
    updateData,
    [200, 404, 409],
    'write'
  );

  check(response, {
    'plan updated or conflict handled': (r) => r.status === 200 || r.status === 404 || r.status === 409,
    'version incremented on success': (r) => {
      if (r.status !== 200) return true;
      try {
        const body = JSON.parse(r.body);
        return body.version === updateData.version + 1;
      } catch (e) {
        return false;
      }
    },
  });

  if (response.status === 200) {
    return JSON.parse(response.body);
  }

  if (response.status === 409) {
    return { conflict: true, body: response.body ? JSON.parse(response.body) : {} };
  }

  return null;
}

/**
 * Видаляє travel plan (передає ?version= тільки якщо version задано)
 */
export function deleteTravelPlan(planId, version = null) {
  const url = version !== undefined && version !== null
    ? `${ENDPOINTS.TRAVEL_PLAN_BY_ID(planId)}?version=${version}`
    : ENDPOINTS.TRAVEL_PLAN_BY_ID(planId);

  const response = makeRequest(
    'DELETE',
    url,
    null,
    [204, 404, 409],
    'write'
  );

  return check(response, {
    'plan deleted or conflict handled': (r) => r.status === 204 || r.status === 404 || r.status === 409,
  }) && response.status === 204;
}

/**
 * Додає локацію до travel plan (Parent-level versioning через parent_version у тілі)
 */
export function addLocation(planId, locationData) {
  const response = makeRequest(
    'POST',
    ENDPOINTS.LOCATIONS_FOR_PLAN(planId),
    locationData,
    [201, 404, 409],
    'write'
  );

  if (response.status === 409) {
    return { conflict: true };
  }

  if (response.status === 404) {
    return null;
  }

  const success = check(response, {
    'location created successfully': (r) => r.status === 201,
    'location has visit_order': (r) => {
      if (r.status !== 201) return false;
      try {
        const body = JSON.parse(r.body);
        return body.visit_order >= 1;
      } catch (e) {
        return false;
      }
    },
    'location linked to plan': (r) => {
      if (r.status !== 201) return false;
      try {
        const body = JSON.parse(r.body);
        return body.travel_plan_id === planId;
      } catch (e) {
        return false;
      }
    },
  });

  if (response.status !== 201 || !success) {
    console.error(`❌ POST /api/travel-plans/${planId}/locations failed (${response.status}): ${response.body}`);
    return null;
  }

  try {
    return JSON.parse(response.body);
  } catch (e) {
    return null;
  }
}

/**
 * Оновлює локацію (PUT /api/locations/{id} з parent_version у тілі)
 */
export function updateLocation(locationId, updateData) {
  const response = makeRequest(
    'PUT',
    ENDPOINTS.LOCATION_BY_ID(locationId),
    updateData,
    [200, 404, 409],
    'write'
  );

  check(response, {
    'location updated or conflict handled': (r) => r.status === 200 || r.status === 404 || r.status === 409,
  });

  if (response.status === 200) {
    return JSON.parse(response.body);
  }

  if (response.status === 409) {
    return { conflict: true, body: response.body ? JSON.parse(response.body) : {} };
  }

  return null;
}

/**
 * Видаляє локацію (DELETE /api/locations/{id}?parent_version=...)
 */
export function deleteLocation(locationId, parentVersion = null) {
  const url = parentVersion !== undefined && parentVersion !== null
    ? `${ENDPOINTS.LOCATION_BY_ID(locationId)}?parent_version=${parentVersion}`
    : ENDPOINTS.LOCATION_BY_ID(locationId);

  const response = makeRequest(
    'DELETE',
    url,
    null,
    [204, 404, 409],
    'write'
  );

  return check(response, {
    'location deleted or conflict handled': (r) => r.status === 204 || r.status === 404 || r.status === 409,
  }) && response.status === 204;
}

/**
 * Отримує список всіх travel plans
 */
export function listTravelPlans() {
  const response = makeRequest(
    'GET',
    ENDPOINTS.TRAVEL_PLANS,
    null,
    200,
    'read'
  );

  check(response, {
    'plans list retrieved': (r) => r.status === 200,
    'response is array': (r) => {
      if (r.status !== 200) return false;
      try {
        return Array.isArray(JSON.parse(r.body));
      } catch (e) {
        return false;
      }
    },
  });

  if (response.status === 200) {
    return JSON.parse(response.body);
  }
  return null;
}

/**
 * Перевіряє здоров'я API
 */
export function checkHealth() {
  const response = makeRequest(
    'GET',
    ENDPOINTS.HEALTH,
    null,
    200,
    'read'
  );

  return check(response, {
    'API is healthy': (r) => r.status === 200,
    'status is healthy': (r) => {
      if (r.status !== 200) return false;
      try {
        const body = JSON.parse(r.body);
        return body.status === 'healthy';
      } catch (e) {
        return false;
      }
    },
  });
}

/**
 * Виконує валідаційний тест (очікується помилка 400 від Spring Boot)
 */
export function testValidation(method, url, invalidData) {
  const response = makeRequest(
    method,
    url,
    invalidData,
    400,
    'write'
  );

  return check(response, {
    'validation error returned': (r) => r.status === 400,
    'error message present': (r) => {
      if (r.status !== 400) return false;
      try {
        const body = JSON.parse(r.body);
        return Boolean(body.error || body.message || body.errors);
      } catch (e) {
        return false;
      }
    },
  });
}

/**
 * Додає паузу між діями (think time)
 */
export function thinkTime(min = 1, max = 3) {
  const duration = Math.random() * (max - min) + min;
  sleep(duration);
}
import { QUEUES } from "./queues.ts";

// Les processeurs BullMQ (ingest.*, generate.*) arrivent avec STU-016 et suivants.
console.log(`Worker Studia prêt. Files déclarées : ${Object.values(QUEUES).join(", ")}`);

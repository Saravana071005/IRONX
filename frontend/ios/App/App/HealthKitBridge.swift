import Foundation
import HealthKit
import Capacitor

/**
 * IRONX Native Apple Health & HealthKit Bridge
 * Provides direct access to HKHealthStore for daily steps, walking distance,
 * active energy, and windowed dedicated cardio walking sessions.
 */
@objc(HealthKitBridge)
public class HealthKitBridge: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HealthKitBridge"
    public let jsName = "HealthKitBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getAuthorizationStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getDailyStepSummary", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSessionStepSamples", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSessionDistanceAndEnergy", returnType: CAPPluginReturnPromise)
    ]

    private let healthStore = HKHealthStore()

    // HealthKit Quantity Types
    private var stepCountType: HKQuantityType? {
        return HKQuantityType.quantityType(forIdentifier: .stepCount)
    }
    private var distanceWalkingType: HKQuantityType? {
        return HKQuantityType.quantityType(forIdentifier: .distanceWalkingRunning)
    }
    private var activeEnergyType: HKQuantityType? {
        return HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned)
    }
    private var workoutType: HKWorkoutType {
        return HKWorkoutType.workoutType()
    }

    /**
     * Checks if HealthKit is supported on this device (iOS iPhone supports HKHealthStore; iPad/iPod may vary).
     */
    @objc func isAvailable(_ call: CAPPluginCall) {
        let available = HKHealthStore.isHealthDataAvailable()
        call.resolve([
            "available": available,
            "platform": "ios"
        ])
    }

    /**
     * Requests authorization for Step Count, Distance, Active Energy, and Workouts.
     */
    @objc func requestPermissions(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("HealthKit is not available on this device")
            return
        }

        guard let steps = stepCountType,
              let distance = distanceWalkingType,
              let energy = activeEnergyType else {
            call.reject("Unable to initialize required HealthKit sample types")
            return
        }

        let readTypes: Set<HKObjectType> = [steps, distance, energy, workoutType]
        let writeTypes: Set<HKSampleType> = [steps, distance, energy, workoutType]

        healthStore.requestAuthorization(toShare: writeTypes, read: readTypes) { (success, error) in
            if let error = error {
                call.reject("Failed to request Apple Health authorization: \(error.localizedDescription)")
                return
            }

            // In HealthKit, read permission status cannot be probed directly for user privacy reasons (it returns notDetermined or sharingAuthorized for write).
            call.resolve([
                "success": success,
                "status": success ? "granted" : "denied"
            ])
        }
    }

    /**
     * Retrieves authorization status for step count sharing.
     */
    @objc func getAuthorizationStatus(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable(), let steps = stepCountType else {
            call.resolve([
                "status": "unavailable"
            ])
            return
        }

        let status = healthStore.authorizationStatus(for: steps)
        var statusStr = "notDetermined"
        switch status {
        case .sharingAuthorized:
            statusStr = "granted"
        case .sharingDenied:
            statusStr = "denied"
        case .notDetermined:
            statusStr = "notDetermined"
        @unknown default:
            statusStr = "unknown"
        }

        call.resolve([
            "status": statusStr
        ])
    }

    /**
     * Queries cumulative daily steps, walking distance (km), and active energy (kcal) for a specific date (YYYY-MM-DD).
     */
    @objc func getDailyStepSummary(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable(),
              let stepsType = stepCountType else {
            call.reject("HealthKit step count is unavailable")
            return
        }

        let dateStr = call.getString("date") // Format: "YYYY-MM-DD"
        let calendar = Calendar.current
        var targetDate = Date()

        if let dateStr = dateStr {
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd"
            formatter.timeZone = TimeZone.current
            if let parsed = formatter.date(from: dateStr) {
                targetDate = parsed
            }
        }

        let startOfDay = calendar.startOfDay(for: targetDate)
        guard let endOfDay = calendar.date(byAdding: .day, value: 1, to: startOfDay) else {
            call.reject("Failed to calculate day boundary")
            return
        }

        let predicate = HKQuery.predicateForSamples(withStart: startOfDay, end: endOfDay, options: .strictStartDate)

        // Query 1: Steps Cumulative Sum
        let stepQuery = HKStatisticsQuery(quantityType: stepsType, quantitySamplePredicate: predicate, options: .cumulativeSum) { [weak self] (_, result, error) in
            if let error = error {
                call.reject("Error querying daily step count: \(error.localizedDescription)")
                return
            }

            let totalSteps = result?.sumQuantity()?.doubleValue(for: HKUnit.count()) ?? 0.0

            // Query 2: Distance Cumulative Sum
            let distType = self?.distanceWalkingType
            if let distType = distType {
                let distQuery = HKStatisticsQuery(quantityType: distType, quantitySamplePredicate: predicate, options: .cumulativeSum) { (_, distResult, _) in
                    let totalMeters = distResult?.sumQuantity()?.doubleValue(for: HKUnit.meter()) ?? 0.0
                    let totalKm = totalMeters / 1000.0

                    // Query 3: Active Energy
                    let energyType = self?.activeEnergyType
                    if let energyType = energyType {
                        let energyQuery = HKStatisticsQuery(quantityType: energyType, quantitySamplePredicate: predicate, options: .cumulativeSum) { (_, energyResult, _) in
                            let totalKcal = energyResult?.sumQuantity()?.doubleValue(for: HKUnit.kilocalorie()) ?? 0.0

                            call.resolve([
                                "date": dateStr ?? ISO8601DateFormatter().string(from: startOfDay),
                                "steps": round(totalSteps),
                                "distance_km": round(totalKm * 100) / 100,
                                "active_energy_kcal": round(totalKcal * 10) / 10,
                                "source": "apple_health",
                                "last_synced_at": ISO8601DateFormatter().string(from: Date())
                            ])
                        }
                        self?.healthStore.execute(energyQuery)
                    } else {
                        call.resolve([
                            "date": dateStr ?? ISO8601DateFormatter().string(from: startOfDay),
                            "steps": round(totalSteps),
                            "distance_km": round(totalKm * 100) / 100,
                            "active_energy_kcal": 0,
                            "source": "apple_health",
                            "last_synced_at": ISO8601DateFormatter().string(from: Date())
                        ])
                    }
                }
                self?.healthStore.execute(distQuery)
            } else {
                call.resolve([
                    "date": dateStr ?? ISO8601DateFormatter().string(from: startOfDay),
                    "steps": round(totalSteps),
                    "distance_km": 0,
                    "active_energy_kcal": 0,
                    "source": "apple_health",
                    "last_synced_at": ISO8601DateFormatter().string(from: Date())
                ])
            }
        }

        healthStore.execute(stepQuery)
    }

    /**
     * Queries discrete step-count samples specifically between startDate and endDate.
     * Prevents using whole-day steps for session cardio.
     */
    @objc func getSessionStepSamples(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable(),
              let stepsType = stepCountType else {
            call.reject("HealthKit step count is unavailable")
            return
        }

        guard let startMs = call.getDouble("startTime"),
              let endMs = call.getDouble("endTime") else {
            call.reject("startTime and endTime in milliseconds are required")
            return
        }

        let startDate = Date(timeIntervalSince1970: startMs / 1000.0)
        let endDate = Date(timeIntervalSince1970: endMs / 1000.0)

        guard endDate >= startDate else {
            call.reject("endTime must be greater than or equal to startTime")
            return
        }

        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: [])

        let query = HKSampleQuery(sampleType: stepsType, predicate: predicate, limit: HKObjectQueryNoLimit, sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]) { (_, samples, error) in
            if let error = error {
                call.reject("Failed to query session step samples: \(error.localizedDescription)")
                return
            }

            guard let stepSamples = samples as? [HKQuantitySample], !stepSamples.isEmpty else {
                call.resolve([
                    "session_steps": 0,
                    "sample_count": 0,
                    "samples": []
                ])
                return
            }

            var totalSteps: Double = 0.0
            var sampleArray: [[String: Any]] = []

            for sample in stepSamples {
                let count = sample.quantity.doubleValue(for: HKUnit.count())
                totalSteps += count
                sampleArray.append([
                    "steps": round(count),
                    "start": ISO8601DateFormatter().string(from: sample.startDate),
                    "end": ISO8601DateFormatter().string(from: sample.endDate),
                    "source": sample.sourceRevision.source.name
                ])
            }

            call.resolve([
                "session_steps": round(totalSteps),
                "sample_count": sampleArray.count,
                "samples": sampleArray
            ])
        }

        healthStore.execute(query)
    }

    /**
     * Queries walking/running distance and active energy samples strictly for the session time window.
     */
    @objc func getSessionDistanceAndEnergy(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("HealthKit is unavailable")
            return
        }

        guard let startMs = call.getDouble("startTime"),
              let endMs = call.getDouble("endTime") else {
            call.reject("startTime and endTime in milliseconds are required")
            return
        }

        let startDate = Date(timeIntervalSince1970: startMs / 1000.0)
        let endDate = Date(timeIntervalSince1970: endMs / 1000.0)
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: [])

        guard let distType = distanceWalkingType,
              let energyType = activeEnergyType else {
            call.resolve([
                "distance_km": 0.0,
                "active_energy_kcal": 0.0
            ])
            return
        }

        let distQuery = HKStatisticsQuery(quantityType: distType, quantitySamplePredicate: predicate, options: .cumulativeSum) { [weak self] (_, distResult, _) in
            let meters = distResult?.sumQuantity()?.doubleValue(for: HKUnit.meter()) ?? 0.0
            let km = meters / 1000.0

            let energyQuery = HKStatisticsQuery(quantityType: energyType, quantitySamplePredicate: predicate, options: .cumulativeSum) { (_, energyResult, _) in
                let kcal = energyResult?.sumQuantity()?.doubleValue(for: HKUnit.kilocalorie()) ?? 0.0

                call.resolve([
                    "distance_km": round(km * 100) / 100,
                    "active_energy_kcal": round(kcal * 10) / 10
                ])
            }
            self?.healthStore.execute(energyQuery)
        }

        healthStore.execute(distQuery)
    }
}

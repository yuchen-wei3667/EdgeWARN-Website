/**
 * Utility functions for shared styling across components
 */

/**
 * Get color and label for EdgeWARN storm cells based on ProbSevere probability.
 * @param probSevere - Probability of severe weather (0-100)
 */
export const getCellSeverityStyle = (probSevere: number | undefined | null) => {
    let color = '#3b82f6'; // Default Blue ( < 5% )
    let label = 'Low Risk';
    let tailwindBg = 'bg-blue-500'; // For generic dot styling
    let tailwindGlow = 'rgba(59, 130, 246, 0.4)';

    if (probSevere !== undefined && probSevere !== null) {
        if (probSevere >= 60) {
            color = '#d946ef'; // Magenta (High/Extreme)
            label = 'Extreme Risk';
            tailwindBg = 'bg-fuchsia-500';
            tailwindGlow = 'rgba(217, 70, 239, 0.6)';
        } else if (probSevere >= 35) {
            color = '#ef4444'; // Red (Moderate)
            label = 'High Risk';
            tailwindBg = 'bg-red-500';
            tailwindGlow = 'rgba(239, 68, 68, 0.6)';
        } else if (probSevere >= 20) {
            color = '#f97316'; // Orange (Enhanced)
            label = 'Moderate Risk';
            tailwindBg = 'bg-orange-500';
            tailwindGlow = 'rgba(249, 115, 22, 0.6)';
        } else if (probSevere >= 10) {
            color = '#eab308'; // Yellow (Slight)
            label = 'Slight Risk';
            tailwindBg = 'bg-yellow-500';
            tailwindGlow = 'rgba(234, 179, 8, 0.6)';
        } else if (probSevere >= 5) {
            color = '#22c55e'; // Green (Marginal)
            label = 'Marginal Risk';
            tailwindBg = 'bg-green-500';
            tailwindGlow = 'rgba(34, 197, 94, 0.6)';
        }
    }

    return { color, label, tailwindBg, tailwindGlow };
};

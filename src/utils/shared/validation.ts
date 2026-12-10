// src/utils/shared/validation.ts

/**
 * Validation helpers for Roam references
 */

export class ValidationUtils {
  // UID validation constants
  static readonly UID_MIN_LENGTH = 6;
  static readonly UID_MAX_LENGTH = 20;
  static readonly UID_REGEX = /^[a-zA-Z0-9_-]+$/;

  /**
   * Validates if a string is a valid Roam block UID
   */
  static isValidUID(uid: string): boolean {
    if (!uid || typeof uid !== 'string') {
      return false;
    }

    const trimmed = uid.trim();
    
    // Check length constraints
    if (trimmed.length < this.UID_MIN_LENGTH || trimmed.length > this.UID_MAX_LENGTH) {
      return false;
    }

    // Check character constraints
    return this.UID_REGEX.test(trimmed);
  }

  /**
   * Sanitizes and validates a UID, removing common artifacts
   */
  static sanitizeUID(uid: string): string | null {
    if (!uid || typeof uid !== 'string') {
      return null;
    }

    // Remove trailing ellipsis that might be added by Roam
    let cleaned = uid.trim().replace(/\.{3,}$/, '');
    
    // Remove any surrounding whitespace or quotes
    cleaned = cleaned.replace(/^["'\s]+|["'\s]+$/g, '');

    return this.isValidUID(cleaned) ? cleaned : null;
  }

  /**
   * Validates if a string is a valid Roam page name
   */
  static isValidPageName(pageName: string): boolean {
    if (!pageName || typeof pageName !== 'string') {
      return false;
    }

    const trimmed = pageName.trim();
    
    // Page names can't be empty or too long
    if (trimmed.length === 0 || trimmed.length > 500) {
      return false;
    }

    // Exclude common false positives
    const excludePatterns = [
      /^https?:\/\//, // URLs
      /^[\w.-]+@[\w.-]+\.\w+$/, // Email addresses
      /^\d+$/, // Pure numbers
      /^[(),.\s]*$/ // Only punctuation and spaces
    ];

    return !excludePatterns.some(pattern => pattern.test(trimmed));
  }
}

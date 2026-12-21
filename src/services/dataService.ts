import {
  AvailabilityBlock,
  BookingEnquiry,
  AvailabilityStatus,
  EnquiryStatus,
} from '../types';
import {
  INITIAL_AVAILABILITY_BLOCKS,
  INITIAL_ENQUIRIES,
} from './mockData';

const STORAGE_KEYS = {
  AVAILABILITY: 'kn_lawn_availability_v1',
  ENQUIRIES: 'kn_lawn_enquiries_v1',
};

// Safe localStorage access with memory fallback
class DataStore {
  private memoryFallback: Record<string, any> = {};

  private getItem<T>(key: string, defaultValue: T): T {
    try {
      const stored = localStorage.getItem(key);
      if (stored) {
        return JSON.parse(stored) as T;
      }
    } catch {
      if (this.memoryFallback[key] !== undefined) {
        return this.memoryFallback[key] as T;
      }
    }
    return defaultValue;
  }

  private setItem<T>(key: string, value: T): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      this.memoryFallback[key] = value;
    }
  }

  // --- Availability ---
  getAvailabilityBlocks(): AvailabilityBlock[] {
    return this.getItem<AvailabilityBlock[]>(
      STORAGE_KEYS.AVAILABILITY,
      INITIAL_AVAILABILITY_BLOCKS
    );
  }

  getDateStatus(dateStr: string): {
    status: AvailabilityStatus;
    block?: AvailabilityBlock;
  } {
    const blocks = this.getAvailabilityBlocks();
    // A date falls in block if startDate <= dateStr <= endDate
    const match = blocks.find(
      (b) => dateStr >= b.startDate && dateStr <= b.endDate
    );
    if (match) {
      return { status: match.status, block: match };
    }
    return { status: 'available' };
  }

  checkConflict(
    startDate: string,
    endDate: string,
    excludeBlockId?: string
  ): AvailabilityBlock | null {
    const blocks = this.getAvailabilityBlocks();
    for (const b of blocks) {
      if (excludeBlockId && b.id === excludeBlockId) continue;
      // Overlap formula: (startDate <= b.endDate) and (endDate >= b.startDate)
      if (startDate <= b.endDate && endDate >= b.startDate) {
        if (b.status === 'unavailable' || b.status === 'pending') {
          return b;
        }
      }
    }
    return null;
  }

  saveAvailabilityBlock(
    blockData: Omit<AvailabilityBlock, 'id' | 'createdAt'> & { id?: string }
  ): { success: boolean; conflictBlock?: AvailabilityBlock; block?: AvailabilityBlock } {
    const conflict = this.checkConflict(
      blockData.startDate,
      blockData.endDate,
      blockData.id
    );

    if (conflict) {
      return { success: false, conflictBlock: conflict };
    }

    const blocks = this.getAvailabilityBlocks();
    const now = new Date().toISOString();

    if (blockData.id) {
      const idx = blocks.findIndex((b) => b.id === blockData.id);
      if (idx !== -1) {
        const updated = { ...blocks[idx], ...blockData };
        blocks[idx] = updated;
        this.setItem(STORAGE_KEYS.AVAILABILITY, blocks);
        this.notifyChange('availability');
        return { success: true, block: updated };
      }
    }

    const newBlock: AvailabilityBlock = {
      ...blockData,
      id: `av-${Date.now()}`,
      createdAt: now,
    };
    blocks.push(newBlock);
    this.setItem(STORAGE_KEYS.AVAILABILITY, blocks);
    this.notifyChange('availability');
    return { success: true, block: newBlock };
  }

  deleteAvailabilityBlock(id: string): void {
    const blocks = this.getAvailabilityBlocks();
    const filtered = blocks.filter((b) => b.id !== id);
    this.setItem(STORAGE_KEYS.AVAILABILITY, filtered);
    this.notifyChange('availability');
  }

  // --- Enquiries ---
  getEnquiries(): BookingEnquiry[] {
    return this.getItem<BookingEnquiry[]>(STORAGE_KEYS.ENQUIRIES, INITIAL_ENQUIRIES);
  }

  getEnquiryById(id: string): BookingEnquiry | undefined {
    return this.getEnquiries().find((e) => e.id === id);
  }

  submitEnquiry(
    data: Omit<BookingEnquiry, 'id' | 'referenceCode' | 'status' | 'createdAt' | 'updatedAt'>
  ): BookingEnquiry {
    const now = new Date().toISOString();
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const referenceCode = `KNL-2026-${randomSuffix}`;

    const newEnquiry: BookingEnquiry = {
      ...data,
      id: `enq-${Date.now()}`,
      referenceCode,
      status: 'new',
      createdAt: now,
      updatedAt: now,
      privateAdminNotes: 'Submitted through online public enquiry form.',
    };

    const enquiries = this.getEnquiries();
    enquiries.unshift(newEnquiry);
    this.setItem(STORAGE_KEYS.ENQUIRIES, enquiries);
    this.notifyChange('enquiries');
    return newEnquiry;
  }

  updateEnquiryStatus(
    id: string,
    status: EnquiryStatus,
    adminNotes?: string,
    createCalendarBlock = false
  ): { enquiry: BookingEnquiry; blockCreated?: AvailabilityBlock; conflict?: AvailabilityBlock } {
    const enquiries = this.getEnquiries();
    const idx = enquiries.findIndex((e) => e.id === id);
    if (idx === -1) throw new Error('Enquiry not found');

    const enquiry = enquiries[idx];
    let conflictFound: AvailabilityBlock | null = null;
    let createdBlock: AvailabilityBlock | undefined = undefined;

    if (status === 'confirmed' && createCalendarBlock) {
      const conflict = this.checkConflict(enquiry.preferredDate, enquiry.preferredDate);
      if (conflict) {
        conflictFound = conflict;
      } else {
        const blockResult = this.saveAvailabilityBlock({
          startDate: enquiry.preferredDate,
          endDate: enquiry.preferredDate,
          status: 'unavailable',
          privateNote: `Confirmed Booking: ${enquiry.customerName} (${enquiry.referenceCode})`,
          linkedBookingId: enquiry.id,
        });
        if (blockResult.block) {
          createdBlock = blockResult.block;
        }
      }
    }

    const updated: BookingEnquiry = {
      ...enquiry,
      status,
      updatedAt: new Date().toISOString(),
      privateAdminNotes: adminNotes !== undefined ? adminNotes : enquiry.privateAdminNotes,
    };

    enquiries[idx] = updated;
    this.setItem(STORAGE_KEYS.ENQUIRIES, enquiries);
    this.notifyChange('enquiries');

    return {
      enquiry: updated,
      blockCreated: createdBlock,
      conflict: conflictFound || undefined,
    };
  }

  // Event listener subscription for multi-component reactivity
  private listeners: Array<() => void> = [];

  subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notifyChange(_domain: string): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch (err) {
        console.error(err);
      }
    });
  }
}

export const dataService = new DataStore();
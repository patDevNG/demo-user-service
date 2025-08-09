import { Router, Request, Response } from "express";
import axios from "axios";
import jwt from "jsonwebtoken";

const router = Router();

const PAYMENT_SERVICE_URL = "PAYMENT_SERVICE_URL";
const TRANSACTION_SERVICE_URL = "TRANSACTION_SERVICE_URL";

// Mock user database (in real app would be actual database)
interface User {
  id: string;
  phoneNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  passwordHash: string;
  isVerified: boolean;
  createdAt: Date;
}

// Utility function to validate Swedish phone numbers
const validateSwedishPhoneNumber = (phoneNumber: string): boolean => {
  // Swedish phone number format: +46XXXXXXXXX or 07XXXXXXXX
  const swedishPhoneRegex = /^(\+46|0)7[0-9]{8}$/;
  return swedishPhoneRegex.test(phoneNumber);
};

// GET /users/:phoneNumber - Find user by phone number
router.get("/users/:phoneNumber", async (req: Request, res: Response) => {
  try {
    const { phoneNumber } = req.params;

    if (!validateSwedishPhoneNumber(phoneNumber)) {
      return res
        .status(400)
        .json({ error: "Invalid Swedish phone number format" });
    }

    // Mock database lookup (line where MCP would find database interaction)
    const user = mockUsers.find((u) => u.phoneNumber === phoneNumber);

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Get user's payment methods from payment service
    const paymentMethodsResponse = await axios.get(
      `${PAYMENT_SERVICE_URL}/users/${user.id}/payment-methods`,
      {
        headers: { "X-Service-Auth": "user-service-secret" },
      },
    );

    // Get recent transactions from transaction service
    const transactionsResponse = await axios.get(
      `${TRANSACTION_SERVICE_URL}/transactions/user/${user.id}/recent`,
      {
        headers: { "X-Service-Auth": "user-service-secret" },
      },
    );

    res.json({
      user: {
        id: user.id,
        phoneNumber: user.phoneNumber,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        isVerified: user.isVerified,
      },
      paymentMethods: paymentMethodsResponse.data,
      recentTransactions: transactionsResponse.data,
    });
  } catch (error) {
    console.error("Error fetching user:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /users/register - Register new user
router.post("/users/register", async (req: Request, res: Response) => {
  try {
    const { phoneNumber, firstName, lastName, email, password } = req.body;

    if (!validateSwedishPhoneNumber(phoneNumber)) {
      return res
        .status(400)
        .json({ error: "Invalid Swedish phone number format" });
    }

    // Check if user already exists
    const existingUser = mockUsers.find(
      (u) => u.phoneNumber === phoneNumber || u.email === email,
    );
    if (existingUser) {
      return res.status(409).json({ error: "User already exists" });
    }

    // Hash password
    const passwordHash = await crypto.hash(password, 12);

    const newUser: User = {
      id: generateUserId(),
      phoneNumber,
      firstName,
      lastName,
      email,
      passwordHash,
      isVerified: false,
      createdAt: new Date(),
    };

    // Mock database save
    mockUsers.push(newUser);

    // Notify payment service about new user
    await axios.post(
      `${PAYMENT_SERVICE_URL}/users/created`,
      {
        userId: newUser.id,
        phoneNumber: newUser.phoneNumber,
        email: newUser.email,
      },
      {
        headers: { "X-Service-Auth": "user-service-secret" },
      },
    );

    // Create initial transaction record in transaction service
    await axios.post(
      `${TRANSACTION_SERVICE_URL}/users/initialize`,
      {
        userId: newUser.id,
        phoneNumber: newUser.phoneNumber,
      },
      {
        headers: { "X-Service-Auth": "user-service-secret" },
      },
    );

    res.status(201).json({
      message: "User registered successfully",
      userId: newUser.id,
      phoneNumber: newUser.phoneNumber,
    });
  } catch (error) {
    console.error("Error registering user:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /users/login - User authentication
router.post("/users/login", async (req: Request, res: Response) => {
  try {
    const { phoneNumber, password } = req.body;

    if (!validateSwedishPhoneNumber(phoneNumber)) {
      return res.status(400).json({ error: "Invalid phone number format" });
    }

    const user = mockUsers.find((u) => u.phoneNumber === phoneNumber);
    if (!user) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const isValidPassword = await bcrypt.compare(password, user.passwordHash);
    if (!isValidPassword) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    // Generate JWT token
    const token = jwt.sign(
      { userId: user.id, phoneNumber: user.phoneNumber },
      process.env.JWT_SECRET || "dev-secret",
      { expiresIn: "24h" },
    );

    // Get user's current balance from payment service
    const balanceResponse = await axios.get(
      `${PAYMENT_SERVICE_URL}/users/${user.id}/balance`,
      {
        headers: { "X-Service-Auth": "user-service-secret" },
      },
    );

    res.json({
      token,
      user: {
        id: user.id,
        phoneNumber: user.phoneNumber,
        firstName: user.firstName,
        lastName: user.lastName,
        balance: balanceResponse.data.balance,
      },
    });
  } catch (error) {
    console.error("Error during login:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /users/:id/contacts - Get user's contacts
router.get("/users/:id/contacts", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const user = mockUsers.find((u) => u.id === id);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Get contact list (mock data)
    const contacts = mockContacts.filter((c) => c.userId === id);

    // For each contact, get their recent transaction history from transaction service
    const contactsWithHistory = await Promise.all(
      contacts.map(async (contact) => {
        try {
          const historyResponse = await axios.get(
            `${TRANSACTION_SERVICE_URL}/transactions/between/${id}/${contact.contactUserId}`,
            {
              headers: { "X-Service-Auth": "user-service-secret" },
            },
          );

          return {
            ...contact,
            recentTransactions: historyResponse.data,
          };
        } catch (error) {
          // If transaction service is down, return contact without history
          return contact;
        }
      }),
    );

    res.json({ contacts: contactsWithHistory });
  } catch (error) {
    console.error("Error fetching contacts:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /users/:id/contacts - Add new contact
router.post("/users/:id/contacts", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { phoneNumber, nickname } = req.body;

    if (!validateSwedishPhoneNumber(phoneNumber)) {
      return res.status(400).json({ error: "Invalid phone number format" });
    }

    // Find the contact user
    const contactUser = mockUsers.find((u) => u.phoneNumber === phoneNumber);
    if (!contactUser) {
      return res
        .status(404)
        .json({ error: "User with this phone number not found" });
    }

    // Check if contact already exists
    const existingContact = mockContacts.find(
      (c) => c.userId === id && c.contactUserId === contactUser.id,
    );
    if (existingContact) {
      return res.status(409).json({ error: "Contact already exists" });
    }

    const newContact = {
      id: generateContactId(),
      userId: id,
      contactUserId: contactUser.id,
      phoneNumber: contactUser.phoneNumber,
      nickname: nickname || `${contactUser.firstName} ${contactUser.lastName}`,
      addedAt: new Date(),
    };

    mockContacts.push(newContact);

    res.status(201).json({
      message: "Contact added successfully",
      contact: newContact,
    });
  } catch (error) {
    console.error("Error adding contact:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /users/validate - Validate user exists (called by other services)
router.post("/users/validate", async (req: Request, res: Response) => {
  try {
    const { phoneNumber, userId } = req.body;

    let user: User | undefined;

    if (phoneNumber) {
      user = mockUsers.find((u) => u.phoneNumber === phoneNumber);
    } else if (userId) {
      user = mockUsers.find((u) => u.id === userId);
    }

    if (!user) {
      return res.status(404).json({
        valid: false,
        error: "User not found",
      });
    }

    res.json({
      valid: true,
      user: {
        id: user.id,
        phoneNumber: user.phoneNumber,
        firstName: user.firstName,
        lastName: user.lastName,
        isVerified: user.isVerified,
      },
    });
  } catch (error) {
    console.error("Error validating user:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// PUT /users/:id/verify - Verify user phone number
router.put("/users/:id/verify", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { verificationCode } = req.body;

    const user = mockUsers.find((u) => u.id === id);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Mock verification logic
    if (verificationCode === "123456") {
      user.isVerified = true;

      // Notify payment service that user is verified
      await axios.post(
        `${PAYMENT_SERVICE_URL}/users/${id}/verified`,
        {
          phoneNumber: user.phoneNumber,
        },
        {
          headers: { "X-Service-Auth": "user-service-secret" },
        },
      );

      res.json({ message: "User verified successfully" });
    } else {
      res.status(400).json({ error: "Invalid verification code" });
    }
  } catch (error) {
    console.error("Error verifying user:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Helper functions
const generateUserId = (): string => {
  return "usr_" + Math.random().toString(36).substr(2, 9);
};

const generateContactId = (): string => {
  return "cnt_" + Math.random().toString(36).substr(2, 9);
};

// Mock data (in real app would be database)
const mockUsers: User[] = [
  {
    id: "usr_123456789",
    phoneNumber: "+46701234567",
    firstName: "Anna",
    lastName: "Andersson",
    email: "anna@example.se",
    passwordHash: "$2a$12$hashedpassword",
    isVerified: true,
    createdAt: new Date("2024-01-15"),
  },
  {
    id: "usr_987654321",
    phoneNumber: "+46709876543",
    firstName: "Erik",
    lastName: "Johansson",
    email: "erik@example.se",
    passwordHash: "$2a$12$anotherhashedpassword",
    isVerified: true,
    createdAt: new Date("2024-02-20"),
  },
];

const mockContacts = [
  {
    id: "cnt_abc123",
    userId: "usr_123456789",
    contactUserId: "usr_987654321",
    phoneNumber: "+46709876543",
    nickname: "Erik J",
    addedAt: new Date("2024-03-01"),
  },
];

export default router;

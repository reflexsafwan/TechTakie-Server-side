require("dotenv").config();
const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const jwt = require("jsonwebtoken");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");

const port = process.env.PORT || 3000;
const app = express();
// middleware
const corsOptions = {
  origin: ["http://localhost:5173", "http://localhost:5174"],
  credentials: true,
  optionSuccessStatus: 200,
};
app.use(cors(corsOptions));

app.use(express.json());
app.use(cookieParser());

const verifyToken = async (req, res, next) => {
  console.log("verifyToken called");
  const token = req.cookies?.token;

  if (!token) {
    console.log("No token");
    return res.status(401).send({ message: "unauthorized access" });
  }
  jwt.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, decoded) => {
    if (err) {
      console.log("JWT error:", err);
      return res.status(401).send({ message: "unauthorized access" });
    }
    req.user = decoded;
    next();
  });
};
// admin middleware
const requireAdmin = (req, res, next) => {
  if (req.user?.role !== "admin") {
    return res.status(403).send({ message: "forbidden: admin only" });
  }
  next();
};
// modarator middleware
const requireModerator = (req, res, next) => {
  console.log("requireModerator called. Role:", req.user?.role);
  if (req.user?.role === "moderator" || req.user?.role === "admin") {
    return next();
  }
  console.log("Forbidden. Role:", req.user?.role);
  return res.status(403).send({ message: "forbidden: moderator only" });
};

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(process.env.MONGODB_URI, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});
async function run() {
  const db = client.db("TechieTakeDB");
  const userCollection = db.collection("users");
  const productsCollection = db.collection("products");

  try {
    // Generate jwt token
    // app.post("/jwt", async (req, res) => {
    //   const email = req.body;
    //   const token = jwt.sign(email, process.env.ACCESS_TOKEN_SECRET, {
    //     expiresIn: "365d",
    //   });
    //   res
    //     .cookie("token", token, {
    //       httpOnly: true,
    //       secure: process.env.NODE_ENV === "production",
    //       sameSite: process.env.NODE_ENV === "production" ? "none" : "strict",
    //     })
    //     .send({ success: true });
    // });

    app.post("/jwt", async (req, res) => {
      const { email } = req.body;
      // fetch the user to get the role from DB
      const user = await userCollection.findOne({ email });
      const role = user?.role || "user"; // fallback if user not found
      const token = jwt.sign({ email, role }, process.env.ACCESS_TOKEN_SECRET, {
        expiresIn: "365d",
      });
      res
        .cookie("token", token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: process.env.NODE_ENV === "production" ? "none" : "strict",
        })
        .send({ success: true });
    });

    // Logout;
    app.get("/logout", async (req, res) => {
      try {
        res
          .clearCookie("token", {
            maxAge: 0,
            secure: process.env.NODE_ENV === "production",
            sameSite: process.env.NODE_ENV === "production" ? "none" : "strict",
          })
          .send({ success: true });
      } catch (err) {
        res.status(500).send(err);
      }
    });

    // to dave  products data in the data base

    app.post("/products", async (req, res) => {
      const productData = req.body;

      // Add server-side timestamp and defaults (frontend already sends them, but safer to enforce)
      productData.timestamp = productData.timestamp || new Date().toISOString();
      productData.status = productData.status || "pending";
      productData.upvotes = 0;
      productData.upvotedUsers = [];
      try {
        // Insert into MongoDB
        const result = await productsCollection.insertOne(productData);
        res.send(result);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // GET /products/user?email=user@email.com
    app.get("/products/user", async (req, res) => {
      try {
        const email = req.query.email;
        if (!email) {
          return res.status(400).send({ message: "Email is required." });
        }
        // Find products by ownerEmail
        const products = await productsCollection
          .find({ ownerEmail: email })
          .sort({ timestamp: -1 }) // Latest first
          .toArray();
        res.send(products);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // get products using id
    app.get("/products/:id", verifyToken, async (req, res) => {
      try {
        const id = req.params.id;
        const product = await productsCollection.findOne({
          _id: new ObjectId(id),
        });
        if (!product)
          return res.status(404).send({ message: "Product not found." });
        res.send(product);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    const { ObjectId } = require("mongodb");

    // DELETE /products/:id
    app.delete("/products/:id", async (req, res) => {
      try {
        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          return res.status(400).send({ message: "Invalid product id." });
        }
        const result = await productsCollection.deleteOne({
          _id: new ObjectId(id),
        });
        if (result.deletedCount === 0) {
          return res.status(404).send({ message: "Product not found." });
        }
        res.send({ success: true, message: "Product deleted." });
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // PATCH /products/:id
    app.patch("/products/:id", async (req, res) => {
      try {
        const id = req.params.id;
        const updateData = req.body;

        const result = await productsCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: updateData }
        );
        if (result.matchedCount === 0) {
          return res.status(404).send({ message: "Product not found." });
        }
        res.send({ success: true, message: "Product updated." });
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // Get all products pending review
    app.get(
      "/products/review-queue",
      verifyToken,
      requireModerator,
      async (req, res) => {
        console.log("review-queue route handler called!");
        try {
          const pending = await productsCollection
            .find({ status: "pending" })
            .sort({ timestamp: -1 })
            .toArray();
          res.send(pending);
        } catch (err) {
          console.error("Error in review-queue:", err);
          res.status(500).send({ message: err.message });
        }
      }
    );

    // Get all products pending review
    app.get(
      "/pendig-products/review-queue",
      verifyToken,
      requireModerator,
      async (req, res) => {
        try {
          const pending = await productsCollection
            .find({ status: "pending" })
            .sort({ timestamp: -1 })
            .toArray();
          res.send(pending);
        } catch (err) {
          res.status(500).send({ message: err.message });
        }
      }
    );

    // Accept/Reject
    app.patch(
      "/products/review/:id",
      verifyToken,
      requireModerator,
      async (req, res) => {
        try {
          const id = req.params.id;
          const { status } = req.body;
          if (!["accepted", "rejected"].includes(status)) {
            return res.status(400).send({ message: "Invalid status" });
          }
          const result = await productsCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { status } }
          );
          if (result.matchedCount === 0) {
            return res.status(404).send({ message: "Product not found." });
          }
          res.send({ success: true, message: `Product ${status}` });
        } catch (err) {
          res.status(500).send({ message: err.message });
        }
      }
    );

    // save or update user info in db
    app.post("/add-User", async (req, res) => {
      const userData = req.body;

      userData.created_at = new Date().toISOString();
      userData.last_loggedIn = new Date().toISOString();
      const query = {
        email: userData?.email,
      };
      const alreadyExists = await userCollection.findOne(query);
      console.log("User already exists: ", !!alreadyExists);
      if (!!alreadyExists) {
        console.log("Updating user data......");
        const result = await userCollection.updateOne(query, {
          $set: { last_loggedIn: new Date().toISOString() },
        });
        return res.send(result);
      }

      console.log("Creating user data......");

      const result = await userCollection.insertOne(userData);
      res.send(result);
    });

    // GET /users
    app.get("/users", async (req, res) => {
      try {
        const users = await userCollection.find().toArray();
        res.send(users);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // PATCH /users/role/:id
    app.patch(
      "/users/role/:id",
      verifyToken,
      requireAdmin,
      async (req, res) => {
        try {
          const id = req.params.id;
          const { role } = req.body;
          if (!["user", "moderator", "admin"].includes(role)) {
            return res.status(400).send({ message: "Invalid role" });
          }
          const result = await userCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { role } }
          );
          if (result.matchedCount === 0) {
            return res.status(404).send({ message: "User not found." });
          }
          res.send({ success: true, message: "Role updated." });
        } catch (err) {
          res.status(500).send({ message: err.message });
        }
      }
    );

    // Send a ping to confirm a successful connection
    await client.db("admin").command({ ping: 1 });
    console.log(
      "Pinged your deployment. You successfully connected to MongoDB!"
    );
  } finally {
    // Ensures that the client will close when you finish/error
  }
}
run().catch(console.dir);

app.get("/", (req, res) => {
  res.send("Hello from TechieTake Server..");
});

app.listen(port, () => {
  console.log(`TechieTake  is running on port ${port}`);
});

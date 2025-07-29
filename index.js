require("dotenv").config();
const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const jwt = require("jsonwebtoken");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const Stripe = require("stripe");
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
const port = process.env.PORT || 3000;
const app = express();
// middleware
const corsOptions = {
  origin: [
    "http://localhost:5173",
    "http://localhost:5174",
    "https://tachietake.web.app",
  ],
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
  const couponsCollection = db.collection("coupons");
  const reviewsCollection = db.collection("reviews");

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

    // GET /accepted-products?page=1&limit=9&search=query
    app.get("/accepted-products", async (req, res) => {
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 9;
      const search = req.query.search?.trim().toLowerCase() || "";

      const query = { status: "accepted" };
      if (search) {
        query.$or = [
          { name: { $regex: search, $options: "i" } },
          { tags: { $elemMatch: { $regex: search, $options: "i" } } },
          { description: { $regex: search, $options: "i" } },
        ];
      }

      const total = await productsCollection.countDocuments(query);

      const products = await productsCollection
        .find(query)
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray();

      res.send({
        products,
        total,
        page,
        pages: Math.ceil(total / limit),
      });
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

    // ATCH /products/featured/:id (Moderator/Admin only)

    app.patch(
      "/products/featured/:id",
      verifyToken, // JWT required
      requireModerator, // Only moderator/admin can access
      async (req, res) => {
        const id = req.params.id;
        const { featured } = req.body; // expects: { featured: true/false }

        if (!ObjectId.isValid(id)) {
          return res.status(400).send({ message: "Invalid product id." });
        }

        // Set status to "featured" if featured=true, else set to "accepted"
        const status = featured ? "featured" : "accepted";

        try {
          const result = await productsCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { status } }
          );
          if (result.matchedCount === 0) {
            return res.status(404).send({ message: "Product not found." });
          }
          res.send({ success: true, message: `Product marked as ${status}` });
        } catch (err) {
          console.error("Error in PATCH /products/featured/:id", err);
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

    // GET /products/featured
    app.get("/featured-products", async (req, res) => {
      try {
        const products = await productsCollection
          .find({ status: "featured" })
          .sort({ timestamp: -1 })
          .limit(4)
          .toArray();
        res.send(products);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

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

    // upvote api

    app.post("/products/upvote", verifyToken, async (req, res) => {
      try {
        const { productId } = req.body;
        const userEmail = req.user.email;

        if (!ObjectId.isValid(productId)) {
          return res.status(400).send({ message: "Invalid product id." });
        }

        // Find the product first
        const product = await productsCollection.findOne({
          _id: new ObjectId(productId),
        });

        if (!product) {
          return res.status(404).send({ message: "Product not found." });
        }

        // Prevent owner from upvoting
        if (product.ownerEmail === userEmail) {
          return res
            .status(400)
            .send({ message: "You cannot upvote your own product." });
        }

        // Prevent duplicate upvotes
        if (product.upvotedUsers && product.upvotedUsers.includes(userEmail)) {
          return res
            .status(400)
            .send({ message: "You already upvoted this product." });
        }

        // Update the product: increment upvotes, add user to upvotedUsers
        const result = await productsCollection.updateOne(
          { _id: new ObjectId(productId) },
          {
            $inc: { upvotes: 1 },
            $push: { upvotedUsers: userEmail },
          }
        );

        if (result.modifiedCount === 0) {
          return res.status(500).send({ message: "Upvote failed." });
        }

        res.send({
          success: true,
          message: "Upvoted!",
          upvotes: (product.upvotes || 0) + 1,
        });
      } catch (err) {
        console.error("Error in POST /products/upvote:", err);
        res.status(500).send({ message: err.message });
      }
    });

    // GET /products/trending
    app.get("/trending-products/trending", async (req, res) => {
      try {
        const trending = await productsCollection
          .find({ status: { $in: ["featured", "accepted"] } }) // only accepted/featured show as trending
          .sort({ upvotes: -1, timestamp: -1 }) // most upvoted, then newest
          .limit(6) // show top 6 trending products
          .toArray();
        res.send(trending);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    app.get(
      "/products/reported",
      verifyToken,
      requireModerator,
      async (req, res) => {
        try {
          const reported = await productsCollection
            .find({ reports: { $exists: true, $not: { $size: 0 } } })
            .sort({ timestamp: -1 })
            .toArray();
          res.send(reported);
        } catch (err) {
          res.status(500).send({ message: err.message });
        }
      }
    );

    // POST /products/report/:id
    app.post("/products/report/:id", verifyToken, async (req, res) => {
      const id = req.params.id;
      const { reason } = req.body; // e.g. { reason: "Spam" }
      const email = req.user.email;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({ message: "Invalid product id." });
      }

      // Prevent duplicate report by same user
      const product = await productsCollection.findOne({
        _id: new ObjectId(id),
      });
      if (product?.reports?.find((r) => r.email === email)) {
        return res
          .status(400)
          .send({ message: "You already reported this product." });
      }

      await productsCollection.updateOne(
        { _id: new ObjectId(id) },
        {
          $push: { reports: { email, reason, date: new Date().toISOString() } },
        }
      );
      res.send({ success: true, message: "Product reported." });
    });

    // GET /products/reported
    app.get(
      "/reported-products",
      verifyToken,
      requireModerator,
      async (req, res) => {
        try {
          const reported = await productsCollection
            .find({ reports: { $exists: true, $not: { $size: 0 } } })
            .sort({ timestamp: -1 })
            .toArray();
          res.send(reported);
        } catch (err) {
          res.status(500).send({ message: err.message });
        }
      }
    );

    // PATCH /products/clear-reports/:id
    app.patch(
      "/products/clear-reports/:id",
      verifyToken,
      requireModerator,
      async (req, res) => {
        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          return res.status(400).send({ message: "Invalid product id." });
        }
        await productsCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { reports: [] } }
        );
        res.send({ success: true, message: "Reports cleared." });
      }
    );

    app.post("/reviews", verifyToken, async (req, res) => {
      const { productId, description, rating } = req.body;
      if (!productId || !description || !rating) {
        return res.status(400).send({ message: "Missing review info." });
      }

      // Get reviewer details from JWT/user context (set by verifyToken)
      const { email, name, photoURL } = req.user;
      const review = {
        productId,
        reviewerEmail: email,
        reviewerName: name,
        reviewerPhoto: photoURL,
        description,
        rating: Number(rating),
        createdAt: new Date(),
      };

      try {
        await reviewsCollection.insertOne(review);
        res.send({ success: true, message: "Review submitted!" });
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    app.get("/reviews/:productId", async (req, res) => {
      const productId = req.params.productId;
      try {
        const reviews = await reviewsCollection
          .find({ productId })
          .sort({ createdAt: -1 })
          .toArray();
        res.send(reviews);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // GET /coupons
    app.get("/coupons", verifyToken, requireModerator, async (req, res) => {
      try {
        const coupons = await couponsCollection
          .find()
          .sort({ expiresAt: -1 })
          .toArray();
        res.send(coupons);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // POST /coupons
    app.post("/coupons", verifyToken, requireModerator, async (req, res) => {
      const { code, discount, expiresAt, usageLimit } = req.body;
      if (!code || !discount || !expiresAt || !usageLimit) {
        return res.status(400).send({ message: "All fields are required." });
      }
      const exists = await couponsCollection.findOne({ code });
      if (exists)
        return res.status(400).send({ message: "Code already exists." });
      await couponsCollection.insertOne({
        code,
        discount,
        expiresAt: new Date(expiresAt),
        usageLimit,
        used: 0,
      });
      res.send({ success: true });
    });

    // DELETE /coupons/:id
    app.delete(
      "/coupons/:id",
      verifyToken,
      requireModerator,
      async (req, res) => {
        const id = req.params.id;
        await couponsCollection.deleteOne({ _id: new ObjectId(id) });
        res.send({ success: true });
      }
    );
    // PATCH /coupons/:id
    app.patch(
      "/coupons/:id",
      verifyToken,
      requireModerator,
      async (req, res) => {
        const id = req.params.id;
        const { code, discount, expiresAt, usageLimit } = req.body;
        if (!code || !discount || !expiresAt || !usageLimit) {
          return res.status(400).send({ message: "All fields are required." });
        }
        await couponsCollection.updateOne(
          { _id: new ObjectId(id) },
          {
            $set: {
              code,
              discount,
              expiresAt: new Date(expiresAt),
              usageLimit,
            },
          }
        );
        res.send({ success: true });
      }
    );
    // GET /coupons/active
    app.get("/coupons/active", async (req, res) => {
      try {
        const now = new Date();
        // Show only non-expired and not over usage limit
        const coupons = await couponsCollection
          .find({
            expiresAt: { $gte: now },
            $expr: { $lt: ["$used", "$usageLimit"] },
          })
          .project({ code: 1, discount: 1, expiresAt: 1, description: 1 })
          .sort({ expiresAt: 1 })
          .toArray();
        res.send(coupons);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // statistics page

    app.get(
      "/admin/statistics",
      verifyToken,
      requireAdmin,
      async (req, res) => {
        try {
          // Get pie chart breakdown: count of products by status
          const pie = await productsCollection
            .aggregate([
              {
                $group: {
                  _id: "$status",
                  count: { $sum: 1 },
                },
              },
            ])
            .toArray();

          // All other stats in one go using $facet
          const agg = await productsCollection
            .aggregate([
              {
                $facet: {
                  totalProducts: [{ $count: "count" }],
                  featured: [
                    { $match: { status: "featured" } },
                    { $count: "count" },
                  ],
                  pending: [
                    { $match: { status: "pending" } },
                    { $count: "count" },
                  ],
                  reported: [
                    {
                      $match: {
                        reports: { $exists: true, $not: { $size: 0 } },
                      },
                    },
                    { $count: "count" },
                  ],
                  totalUpvotes: [
                    { $group: { _id: null, total: { $sum: "$upvotes" } } },
                  ],
                },
              },
            ])
            .toArray();

          const users = await userCollection.estimatedDocumentCount();
          const reviews = await reviewsCollection.estimatedDocumentCount();

          res.send({
            users,
            totalProducts: agg[0].totalProducts[0]?.count || 0,
            featured: agg[0].featured[0]?.count || 0,
            pending: agg[0].pending[0]?.count || 0,
            reported: agg[0].reported[0]?.count || 0,
            totalUpvotes: agg[0].totalUpvotes[0]?.total || 0,
            reviews,
            productPie: pie, // [{_id: "featured", count: 5}, ...]
          });
        } catch (err) {
          res.status(500).send({ message: err.message });
        }
      }
    );

    // save or update user info in db
    // app.post("/add-User", async (req, res) => {
    //   const userData = req.body;

    //   userData.created_at = new Date().toISOString();
    //   userData.last_loggedIn = new Date().toISOString();
    //   const query = {
    //     email: userData?.email,
    //   };
    //   const alreadyExists = await userCollection.findOne(query);
    //   console.log("User already exists: ", !!alreadyExists);

    //   if (alreadyExists) {
    //     return res.status(400).send({ message: "already exists" });
    //   }

    //   console.log("Creating user data......");

    //   const result = await userCollection.insertOne(userData);
    //   res.send(result);
    // });

    // POST /add-user
    app.post("/add-user", async (req, res) => {
      try {
        const userData = req.body;
        if (!userData?.email) {
          return res.status(400).send({ message: "Email is required." });
        }

        userData.last_loggedIn = new Date().toISOString();
        userData.created_at = userData.created_at || new Date().toISOString();

        const query = { email: userData.email };
        const existingUser = await userCollection.findOne(query);

        if (existingUser) {
          // Update last_loggedIn and any other fields you wish to keep in sync
          const update = {
            $set: {
              last_loggedIn: new Date().toISOString(),
              name: userData.name,
              photoURL: userData.photoURL,
              // Add more fields if you wish to keep them updated
            },
          };
          await userCollection.updateOne(query, update);
          return res.send({ updated: true, message: "User updated." });
        } else {
          // Create new user
          const result = await userCollection.insertOne(userData);
          return res.send({ created: true, insertedId: result.insertedId });
        }
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    // stripe payment

    const MEMBERSHIP_PRICE_ID = "price_1RoqM9F09OrXVQspNzNSFmE3"; // Use your Stripe test Price ID

    app.post("/create-membership-session", verifyToken, async (req, res) => {
      const user = req.user;
      try {
        const session = await stripe.checkout.sessions.create({
          payment_method_types: ["card"],
          mode: "subscription",
          line_items: [{ price: MEMBERSHIP_PRICE_ID, quantity: 1 }],
          customer_email: user.email,
          success_url:
            "http://localhost:5173/dashboard/my-profile?success=true",
          cancel_url: "http://localhost:5173/dashboard/my-profile",
          metadata: { userId: user.email },
        });
        res.send({ url: session.url });
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    //  Get Current User (for subscription status)
    app.get("/me", verifyToken, async (req, res) => {
      try {
        const email = req.user.email;
        console.log(email);
        const user = await userCollection.findOne({ email });
        if (!user) return res.status(404).send({ message: "User not found." });
        res.send(user);
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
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
    // await client.db("admin").command({ ping: 1 });
    // console.log(
    //   "Pinged your deployment. You successfully connected to MongoDB!"
    // );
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
